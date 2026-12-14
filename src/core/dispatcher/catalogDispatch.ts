import { isDeepStrictEqual } from "node:util";
import type { AccountView } from "@shared/accounts";
import {
  ACTION_NAMES,
  ACTIONS,
  type ActionActor,
  type ActionName,
  actionRefusal,
  integrationSignInValue,
} from "@shared/actions";
import { ambientMusicTrailValue } from "@shared/ambientActions";
import type { PastCard } from "@shared/cards";
import { projectCostChange } from "@shared/costLimit";
import { CREATE_PANEL_SLOT_ID } from "@shared/createPanelSlot";
import {
  type CoreInvokeChannel,
  type InvokeRequest,
  type InvokeResponse,
  invokeContract,
  parseInvokeRequest,
  type WorkInvokeChannel,
} from "@shared/ipc";
import type { KnowledgeDirectionChange, KnowledgeDirectionHeard } from "@shared/knowledge";
import { PANEL_LINE_WORDS, panelProjectsWords } from "@shared/panelActions";
import {
  arrangePanels,
  defaultArrangement,
  knownPanels,
  movedPanels,
  panelSlot,
  sameArrangement,
} from "@shared/panelArrangement";
import { AUTOMATIC_COMPUTER } from "@shared/placement";
import type { Layout } from "@shared/preferences";
import type { RepoPolicyPatch, RepoSetupResult, RepoView } from "@shared/repos";
import type { RunbookView } from "@shared/runbooks";
import { devicePlace } from "@shared/signIns";
import {
  isWindowChannel,
  WINDOW_ONLY_CHANNELS,
  WINDOW_VALUE_OF,
  type WindowChannel,
} from "@shared/windowAsks";
import { addedPrivateSite } from "../browser/privateSites";
import { keepSeveralTimes } from "../connection/automationCompatibility";
import type { CoreServices } from "../coreServices";
import { unstepped } from "../freeze/passSteps";
import { appPanelGatesOf } from "../personal/appPanelsServed";
import { actionValue } from "../pi/appTools";
import { listSurfaces, type SurfaceView } from "../pi/personalizeTool";
import type { ViewWindows } from "../viewWindows";
import { CHANGES_THERE } from "./accountHandlers";
import { accountTrail } from "./accountTrail";
import type { createActionTrail } from "./actionTrail";

/** Each core request's handler, by channel, as `createCoreDispatcher` builds them. */
export type CoreHandlers = {
  [C in Exclude<CoreInvokeChannel, WorkInvokeChannel>]: (
    ...args: InvokeRequest<C>
  ) => Promise<InvokeResponse<C>> | InvokeResponse<C>;
};

/**
 * Where the captain's words for a direction change were heard is who asked,
 * never what the request says (docs/knowledge.md, "Heard from the
 * captain"): the captain's own window, or the words the first mate cited,
 * which `heardDirection` checked before the actor carried them.
 */
export function heardFromActor<A extends readonly unknown[]>(
  channel: string,
  args: A,
  actor: ActionActor,
): A {
  if (channel !== "inf:knowledge:direction:set") return args;
  const { heard: _claimed, ...change } = args[0] as KnowledgeDirectionChange;
  const heard: KnowledgeDirectionHeard | undefined =
    actor.kind === "captain" ? { from: "window" } : actor.heard;
  return [heard ? { ...change, heard } : change, ...args.slice(1)] as unknown as A;
}

/**
 * One catalog change, run (primitives/app-actions.md, "Operations and
 * lifecycle"): it checks the actor, parses the request, reads the value
 * before, runs the handler and, for an applied change, writes its trail line.
 * `createCoreDispatcher` answers every other request and orders these calls.
 */
export function createCatalogDispatch({
  services,
  handlers,
  runOf,
  trail,
  automation,
  viewWindows,
}: {
  services: CoreServices;
  handlers: CoreHandlers;
  runOf: ReturnType<typeof createActionTrail>["runOf"];
  trail: ReturnType<typeof createActionTrail>["trail"];
  /** What the Scheduler said of this change, set by the automation handlers. */
  automation: { said: string | undefined };
  /** The windows the first mate asks their own Settings (`../viewWindows.ts`). */
  viewWindows: ViewWindows;
}) {
  const dispatch = async <C extends Exclude<CoreInvokeChannel, WorkInvokeChannel>>(
    channel: C,
    rawArgs: unknown,
    actor: ActionActor = { kind: "captain" },
  ): Promise<InvokeResponse<C>> => {
    if (actor.kind === "firstmate" && invokeContract[channel].effect === "change") {
      const line = actor.action && ACTIONS[actor.action];
      if (!line || line.change !== channel)
        throw new Error("The first mate cannot run an operation outside its action catalog.");
      if (
        actor.action === "project-settings" &&
        (rawArgs as [string, RepoPolicyPatch])[1]?.origin !== undefined
      )
        throw new Error("Where a project lives changes only on the app’s exact-change card.");
      const refusal = actionRefusal(line, actor) ?? line.refuses?.(rawArgs as unknown[]) ?? null;
      if (refusal) throw new Error(refusal);
      if (actor.window && !isWindowChannel(channel))
        throw new Error(`${actor.action} changes the first mate's computer, never a window's own.`);
    }
    if (actor.kind === "captain" && actor.window && invokeContract[channel].effect === "change") {
      if (
        !isWindowChannel(channel) ||
        ACTIONS[actor.window.action as ActionName]?.change !== channel
      )
        throw new Error(
          `${actor.window.action} changes the first mate's computer, never a window's own.`,
        );
    }
    // A window's own request, the first mate asked of that computer's window
    // (docs/view.md, "What the first mate asks of a window"), or a panel
    // pressed in that window changed; every other is answered here.
    const window =
      actor.kind === "captain" || actor.kind === "firstmate" ? actor.window : undefined;
    // The line a window's request is built for.
    const windowAction =
      actor.kind === "firstmate"
        ? actor.action
        : actor.kind === "captain"
          ? (actor.window?.action as ActionName | undefined)
          : undefined;
    // A window sets only the fields this request sets (`ActionLine.sets`),
    // each with the value the first mate read (`changes`), and refuses when
    // one moved there to another value since; it answers its own value from
    // just before, which the trail reads (`windowBefore`).
    let changes: { field: string; was?: unknown }[] | undefined;
    let windowBefore: unknown;
    const call = (asked: string, callArgs: readonly unknown[]): Promise<unknown> =>
      window && isWindowChannel(asked)
        ? viewWindows
            .ask(window, asked, callArgs, asked === channel ? changes : undefined)
            .then(({ result, before }) => {
              if (asked === channel && before !== undefined) windowBefore = before;
              return result;
            })
        : WINDOW_ONLY_CHANNELS.has(asked)
          ? Promise.reject(new Error("A key reminder is asked of a window."))
          : Promise.resolve(
              (services.step ?? unstepped)(
                `handler:${asked}`,
                () => {
                  // Judged on the rule as it stands, in the same step as the change.
                  if (asked === channel)
                    keepSeveralTimes(channel, callArgs, actor, (id) =>
                      services.scheduler.saved(id),
                    );
                  return (handlers[asked as keyof CoreHandlers] as (...a: unknown[]) => unknown)(
                    ...callArgs,
                  );
                },
                { tally: true },
              ),
            );
    const args = heardFromActor(channel, parseInvokeRequest(channel, rawArgs), actor);
    const names = ACTION_NAMES.filter(
      (name) =>
        ACTIONS[name].change === channel ||
        (ACTIONS[name].alwaysTrail && ACTIONS[name].channels?.includes(channel)),
    );
    // An act run on a read (Check for updates) changes nothing to compare:
    // its trail is its own answer, so it reads nothing before or after.
    const reads = invokeContract[channel].effect !== "change";
    // Lines that read one value read it once: a window's is asked over the
    // connection, once for every line.
    const readOnce = (seed?: [string, unknown]) => {
      const read = new Map<string, Promise<unknown>>(
        seed ? [[seed[0], Promise.resolve(seed[1])]] : [],
      );
      return (current: string) => {
        if (!read.has(current)) read.set(current, call(current, []));
        return read.get(current) as Promise<unknown>;
      };
    };
    // A window's own value is the one the first mate, or the panel, built its request from.
    const ownCurrent = windowAction ? ACTIONS[windowAction].current : null;
    const readBefore = readOnce(
      window?.read !== undefined && ownCurrent ? [ownCurrent, window.read] : undefined,
    );
    const before = new Map<ActionName, unknown>();
    for (const name of names)
      before.set(
        name,
        ACTIONS[name].current && !reads ? await readBefore(ACTIONS[name].current as string) : null,
      );
    // A change to a computer that runs work's own account or project sign-in
    // is read from what that computer says, not this Mac's.
    const thereAt = CHANGES_THERE[channel];
    const at = thereAt !== undefined ? args[thereAt] : undefined;
    // The computer, as the request names it: by id, or as its options' `deviceId`.
    const named = typeof at === "string" ? at : (at as { deviceId?: unknown } | null)?.deviceId;
    const there = typeof named === "string" ? named : undefined;
    const stateThere = (name: ActionName) => {
      const said = there ? services.deviceSignIns.lastSaid(there) : null;
      return name === "forge-sign-out" || name === "forge-commit-identity"
        ? (said?.forges ?? { signIns: [], hosts: [] })
        : (said?.accounts ?? []);
    };
    const whereThere = there ? services.deviceSignIns.placeOf(there)?.where : undefined;
    if (there) for (const name of names) before.set(name, stateThere(name));
    if (actor.kind === "captain" && actor.projectBefore !== undefined) {
      const current = before.get(names[0] as ActionName);
      const previous = (current as RepoView[]).find((repo) => repo.id === args[0]);
      if (!isDeepStrictEqual(previous, actor.projectBefore))
        throw new Error("The project changed since this card was written. Ask for a new card.");
    }
    if (actor.kind === "firstmate" && names.length) {
      if (!actor.action) throw new Error("Name the catalog action.");
      const old = before.get(actor.action);
      const next = args[0];
      if (
        channel === "inf:accounts:remove" &&
        !there &&
        args[0] === (services.firstmate.boundAccount() ?? services.settings.getFirstmateAccount())
      )
        throw new Error("The first mate cannot disconnect the account it is running on.");
      // Several lines share one request, or a request holds the captain's
      // outbound consent: each line changes only its own fields. A window
      // applies only those fields over its own value, so its other fields,
      // edited there since the read, are never compared here.
      const fields = ACTIONS[actor.action].fields;
      if (
        fields &&
        !window &&
        (channel === "inf:settings:decisions:set" ||
          ACTION_NAMES.filter((name) => ACTIONS[name].change === channel).length > 1)
      ) {
        const previous =
          channel === "inf:settings:decisions:set" ? (old as { settings: unknown }).settings : old;
        const omit = (value: unknown) =>
          Object.fromEntries(
            Object.entries(value as Record<string, unknown>).filter(
              ([key]) => !fields.includes(key),
            ),
          );
        if (!isDeepStrictEqual(omit(previous), omit(next))) {
          if (channel === "inf:settings:decisions:set")
            throw new Error("Decision model changes cannot change outbound consent.");
          const group =
            channel === "inf:presence:set"
              ? "presence"
              : channel === "inf:settings:routing:set"
                ? "routing"
                : channel === "inf:settings:layout:set"
                  ? "panel"
                  : "appearance";
          throw new Error(`Only the named ${group} action may change.`);
        }
      }
    }
    if (channel === "inf:settings:layout:set") {
      // A window's own layout is the one it read before.
      const oldLayout = (
        window ? before.get(names[0] as ActionName) : services.preferences.get().layout
      ) as Layout;
      const newLayout = args[0] as typeof oldLayout;
      const fields = ["collapsedPanels", "hiddenPanels"] as const;
      const changed = new Set(
        fields.flatMap((field) =>
          [...new Set([...Object.keys(oldLayout[field]), ...Object.keys(newLayout[field])])].filter(
            (key) => !isDeepStrictEqual(oldLayout[field][key], newLayout[field][key]),
          ),
        ),
      );
      // A set without each panel's projects keeps the saved ones.
      if (newLayout.panelProjects !== undefined) {
        const was = oldLayout.panelProjects ?? {};
        const now = newLayout.panelProjects;
        for (const key of new Set([...Object.keys(was), ...Object.keys(now)]))
          if (!isDeepStrictEqual(was[key], now[key])) changed.add(key);
      }
      // A set without an arrangement keeps the saved one (INF-2344).
      if (newLayout.arrangement) {
        // The slot is the app's own chrome, not a panel: it is hidden or
        // shown, never moved, so it has no place in the arrangement.
        if (panelSlot(newLayout.arrangement, CREATE_PANEL_SLOT_ID))
          throw new Error(
            `${CREATE_PANEL_SLOT_ID} always sits at the top of the left rail; it can only be hidden or shown.`,
          );
        // Against where every panel sat, the ones the saved arrangement had
        // not written in yet included, so moving one of those is a move too.
        const sat = arrangePanels(oldLayout, knownPanels(services.personal.snapshot()));
        for (const id of movedPanels(sat, newLayout.arrangement)) changed.add(id);
      }
      // The first mate moves one panel at a time, or puts every one back
      // where it asks to be, as Settings → Panels' Reset does.
      const reset =
        newLayout.arrangement !== undefined &&
        sameArrangement(
          newLayout.arrangement,
          defaultArrangement(knownPanels(services.personal.snapshot())),
        ) &&
        isDeepStrictEqual(newLayout.hiddenPanels, oldLayout.hiddenPanels) &&
        isDeepStrictEqual(newLayout.collapsedPanels, oldLayout.collapsedPanels);
      if (actor.kind === "firstmate" && !reset && changed.size > 1)
        throw new Error("Change one panel at a time.");
      const surfaces = listSurfaces(
        oldLayout,
        services.personal.snapshot(),
        appPanelGatesOf(services),
      );
      // An app panel waiting on its gate has its place too, and Settings → Panels moves it.
      const known = new Set([
        ...surfaces.map((surface) => surface.id),
        ...knownPanels(services.personal.snapshot()).map((panel) => panel.id),
      ]);
      for (const key of changed) {
        if (!known.has(key))
          throw new Error(
            `No surface "${key}". Your surfaces: ${surfaces.map((s) => s.id).join(", ")}. The captain's panels switch is in Settings.`,
          );
      }
    }
    if (window && windowAction && WINDOW_VALUE_OF[channel as WindowChannel]) {
      // Every field this request sets travels, one it sets to the value read
      // included, so one the window moved since is checked, never dropped;
      // a field it leaves alone stays the window's own.
      const base = (before.get(windowAction) ?? {}) as Record<string, unknown>;
      const sets = window.sets;
      changes = (ACTIONS[windowAction].fields ?? [])
        .filter((field) => !field.includes("=") && (!sets || sets.includes(field)))
        .map((field) => ({ field, was: base[field] }));
    }
    if (names.length) automation.said = undefined;
    const result = (await call(channel, args)) as InvokeResponse<C>;
    // Every line's trail reads the window's own value from just before, so
    // an edit made there since the first mate read it is no line of its own.
    if (windowBefore !== undefined) for (const name of names) before.set(name, windowBefore);
    const readAfter = readOnce();
    for (const name of names) {
      // An act's trail is what it did, read from its request and answer.
      const trailOf = ACTIONS[name].trailOf;
      if (trailOf) {
        const said = trailOf(args, result, before.get(name));
        if (said) trail(name, said, actor, ACTIONS[name].settlesAs?.(said));
        continue;
      }
      // A window's setter answers its whole value, validated, so a change it
      // acknowledged is never lost to a read after it.
      const after = there
        ? stateThere(name)
        : window
          ? result
          : ACTIONS[name].current
            ? await readAfter(ACTIONS[name].current as string)
            : null;
      if (
        !ACTIONS[name].alwaysTrail &&
        name !== "refresh-usage" &&
        isDeepStrictEqual(actionValue(name, before.get(name)), actionValue(name, after))
      )
        continue;
      const value = actionValue(name, after);
      if (name === "project-setup") {
        const setup = result as RepoSetupResult;
        if (setup.created) trail(name, { repo: setup.repo }, actor);
      } else if (name === "project-remove") {
        const gone = (before.get(name) as RepoView[]).find((repo) => repo.id === args[0]);
        if (gone) trail(name, { repo: gone }, actor);
      } else if (name === "integration-add-mcp") {
        // An addition names its parsed input, not the whole list read back.
        // Each server is a separate act, never part of a settled settings run.
        const [server] = args as InvokeRequest<"inf:integrations:add">;
        trail(name, { name: server.name }, actor);
      } else if (name === "device-remove") {
        trail(name, { device: result }, actor);
      } else if (name === "project-settings") {
        const repo = result as RepoView;
        const was = (before.get(name) as RepoView[]).find((entry) => entry.id === repo.id);
        const details = ["name", "path", "origin"] as const;
        const changed = details.filter((key) => was && was[key] !== repo[key]);
        const descriptions = changed
          .map(
            (key) =>
              `${key === "origin" ? "where it lives" : key === "path" ? "folder" : "name"} to ${repo[key] ?? "kept on this computer"}`,
          )
          .concat(projectCostChange(was?.costLimit, repo.costLimit));
        if (
          JSON.stringify(was?.placementRequirements) !== JSON.stringify(repo.placementRequirements)
        )
          descriptions.push("computer requirements");
        // Require pull request checks (docs/forge.md, "A project with no checks").
        if (was && !was.noChecks !== !repo.noChecks)
          descriptions.push(`${repo.noChecks ? "runs no" : "requires"} pull request checks`);
        const description = descriptions.length
          ? `Changed ${repo.name}: ${descriptions.join("; ")}.`
          : undefined;
        trail(name, { repo, ...(description ? { description } : {}) }, actor);
      } else if (name === "project-file-apply") {
        trail(name, { repo: result }, actor);
      } else if (name === "project-name" || name === "project-move") {
        trail(name, result as Record<string, unknown>, actor);
      } else if (name === "project-batch-answer") {
        // An answer names what was asked, which the held batches read back no longer show.
        const [repoId, answer] = args as InvokeRequest<"inf:repos:batch-answer">;
        trail(name, { repoId, answer }, actor);
      } else if (name === "project-runs-on") {
        const repo = result as RepoView;
        const was = (before.get(name) as RepoView[]).find((entry) => entry.id === repo.id);
        const where =
          repo.runsOn === AUTOMATIC_COMPUTER
            ? "automatically"
            : repo.runsOn
              ? devicePlace(services.devices.list(), repo.runsOn).said.where
              : null;
        trail(name, { repo, fromHere: !was?.runsOn, where }, actor);
      } else if (name === "panel") {
        const old = before.get(name) as Layout;
        const next = after as typeof old;
        const snapshot = services.personal.snapshot();
        const surfaces = listSurfaces(next, snapshot, appPanelGatesOf(services));
        const prior = listSurfaces(old, snapshot, appPanelGatesOf(services));
        // The panel the first mate named, by its id or its title, as its
        // request resolves it, or the one the captain's own write moved.
        const target =
          actor.kind === "firstmate"
            ? actor.target
            : (args as InvokeRequest<"inf:settings:layout:set">)[1]?.moved;
        const named =
          target === undefined
            ? undefined
            : (surfaces.find((surface) => surface.id === target) ??
              surfaces.find((surface) => surface.title.toLowerCase() === target.toLowerCase()));
        const moved = next.arrangement
          ? movedPanels(arrangePanels(old, knownPanels(snapshot)), next.arrangement, named?.id)
          : [];
        // Reset to defaults, or any change that moved several panels at
        // once, is one line, never one per panel.
        let said = false;
        if (moved.length > 1 && next.arrangement) {
          said = true;
          const reset = sameArrangement(
            next.arrangement,
            defaultArrangement(knownPanels(snapshot)),
          );
          trail(
            name,
            {
              surface: PANEL_LINE_WORDS.panels,
              description: reset ? PANEL_LINE_WORDS.reset : PANEL_LINE_WORDS.rearranged,
            },
            actor,
          );
        }
        for (const surface of surfaces) {
          const previous = prior.find((s) => s.id === surface.id);
          if (!previous) continue;
          const state = (view: typeof surface, layout: Layout) => ({
            placement: view.placement,
            place: view.place ?? null,
            hidden: view.hidden,
            projects: layout.panelProjects?.[view.id] ?? null,
          });
          const was = state(previous, old);
          const now = state(surface, next);
          const movedHere = moved.length === 1 && moved[0] === surface.id;
          const projectsMoved = !isDeepStrictEqual(was.projects, now.projects);
          if (!movedHere && was.hidden === now.hidden && !projectsMoved) continue;
          // A settled run's line says what changed since its first step.
          const start = (runOf(name, surface.id, actor)?.from as typeof was | undefined) ?? was;
          const descriptions: string[] = [];
          if (
            movedHere &&
            !isDeepStrictEqual(
              { placement: start.placement, place: start.place },
              { placement: now.placement, place: now.place },
            )
          )
            descriptions.push(`moved to ${whereNow(surface, surfaces)}`);
          if (start.hidden !== now.hidden) descriptions.push(now.hidden ? "hidden" : "shown");
          if (!isDeepStrictEqual(start.projects ?? null, now.projects))
            descriptions.push(panelProjectsWords(now.projects, services.taskProtocol.projects()));
          said = true;
          trail(name, { surface: surface.title, description: descriptions.join("; ") }, actor, {
            target: surface.id,
            from: was,
            to: now,
          });
        }
        // A More pick of a panel already at its edge, or a reset that took
        // only a More pick or older saved places, moved nothing on screen
        // and is still one line.
        if (!said) {
          const pick = next.morePick && next.morePick !== old.morePick ? next.morePick : undefined;
          const picked = pick ? surfaces.find((surface) => surface.id === pick) : undefined;
          const reset =
            next.arrangement !== undefined &&
            sameArrangement(next.arrangement, defaultArrangement(knownPanels(snapshot))) &&
            (old.morePick !== undefined || Object.keys(old.placements ?? {}).length > 0);
          if (picked)
            trail(name, { surface: picked.title, description: PANEL_LINE_WORDS.morePick }, actor);
          else if (reset)
            trail(
              name,
              { surface: PANEL_LINE_WORDS.panels, description: PANEL_LINE_WORDS.reset },
              actor,
            );
        }
      } else if (name === "panel-collapse") {
        const old = actionValue(name, before.get(name)).collapsedPanels as Record<string, boolean>;
        const next = value.collapsedPanels as Record<string, boolean>;
        for (const surface of new Set([...Object.keys(old), ...Object.keys(next)])) {
          if (!!old[surface] !== !!next[surface])
            trail(name, { surface, collapsed: !!next[surface] }, actor, {
              target: surface,
              from: !!old[surface],
              to: !!next[surface],
            });
        }
      } else if (ACTIONS[name].area === "automation") {
        // The Scheduler's own words of the change, as its trail.
        if (automation.said) trail(name, { text: automation.said }, actor);
      } else if (name === "show-card") {
        // The captain's own click on the Cards row is not news; Firstmate's
        // pointing is, as one feed line and never a card.
        if (actor.kind === "firstmate") trail(name, { title: (result as PastCard).title }, actor);
      } else if (name === "show-task") {
        // As show-card: the first mate's pointing is one feed line.
        if (actor.kind === "firstmate") {
          const shown = result as InvokeResponse<"inf:tasks:show">;
          trail(name, { key: shown.key, title: shown.title }, actor);
        }
      } else if (name === "show-settings") {
        if (actor.kind === "firstmate")
          trail(name, { section: (args[0] as { section: string }).section }, actor);
      } else if (name === "show-whats-new") {
        // As show-card: the captain's own door is not news; Firstmate's is.
        if (actor.kind === "firstmate")
          trail(name, { version: (result as { version: string }).version }, actor);
      } else if (name === "crew-slots") {
        trail(name, { key: args[0], slot: args[1], on: args[2] }, actor, {
          target: `${args[0]} ${args[1]}`,
          from: !args[2],
          to: args[2],
        });
      } else if (name === "crew-speed") {
        const old = before.get(name) as InvokeResponse<"inf:models:slots">;
        const prior = [...old.models, ...old.byName].find(
          (model) => `${model.provider}/${model.id}` === args[0],
        );
        trail(name, { key: args[0], speed: args[1] }, actor, {
          target: String(args[0]),
          from: prior?.speed ?? "standard",
          to: args[1],
        });
      } else if (name === "integration-add") {
        trail(name, integrationSignInValue(channel, args), actor);
      } else if (name === "forge-sign-out") {
        // Names the host, and the computer when it was not this Mac's sign-in.
        trail(name, { host: args[0], ...(whereThere ? { where: whereThere } : {}) }, actor);
      } else if (name === "private-site-allow") {
        trail(name, { site: addedPrivateSite(before.get(name), after) }, actor);
      } else if (name === "direction") {
        const { op, direction, wasHeard } = result as InvokeResponse<"inf:knowledge:direction:set">;
        trail(
          name,
          {
            op,
            text: direction.text,
            heard: Boolean(direction.heard),
            wasHeard: Boolean(wasHeard),
          },
          actor,
        );
        services.corrections?.cases.saved(direction.id);
      } else if (name === "crew-reasoning") {
        trail(name, { key: args[0], slot: args[1], level: args[2] }, actor);
      } else if (name === "crew-slots-reset") {
        trail(name, { provider: args[0] }, actor);
      } else if (name === "firstmate-account") {
        // The line names the account by the captain's own label, never its id.
        const accountId = value.accountId as string | null;
        trail(
          name,
          { label: accountId ? (services.vault.get(accountId)?.label ?? null) : null },
          actor,
          { target: "", from: actionValue(name, before.get(name)), to: value },
        );
      } else if (name === "runbook-copy") {
        const current = after as RunbookView[];
        trail(
          name,
          {
            source: current.find((book) => book.id === args[0])?.name,
            name: current.find((book) => book.id === args[1])?.name,
          },
          actor,
        );
      } else if (name === "runbook") {
        const previous = before.get(name) as RunbookView[];
        const current = after as RunbookView[];
        const book = current.find((book) => book.id === args[0]);
        const was = previous.find((book) => book.id === args[0]);
        if (book && was)
          trail(
            name,
            {
              name: book.name,
              enabled: book.enabled,
              replacement: previous.find(
                (entry) =>
                  entry.id !== book.id &&
                  entry.enabled &&
                  current.some((now) => now.id === entry.id && !now.enabled),
              )?.name,
            },
            actor,
            {
              target: book.id,
              // A replacement also changes another switch; returning this one to its
              // first value must not withdraw the line for that other saved change.
              from: previous,
              to: current,
            },
          );
      } else if (name.startsWith("account-") && ACTIONS[name].change) {
        const { value: said, step } = accountTrail(
          name,
          args,
          before.get(name) as AccountView[],
          after as AccountView[],
          there ? { deviceId: there, ...(whereThere ? { where: whereThere } : {}) } : undefined,
        );
        trail(name, said, actor, step);
      } else if (ACTIONS[name].alwaysTrail || name === "refresh-usage")
        trail(name, ACTIONS[name].alwaysTrail ? {} : value, actor);
      else
        trail(
          name,
          name === "ambient-music" ? ambientMusicTrailValue(value, after) : value,
          actor,
          {
            target: "",
            from: actionValue(name, before.get(name)),
            to: value,
          },
        );
    }
    return result;
  };
  return dispatch;
}

/**
 * Where a moved panel is now, in the words of its Activity line: its slot,
 * and the panel just below it there, else the one just above it.
 */
function whereNow(surface: SurfaceView, surfaces: readonly SurfaceView[]): string {
  const slot = `the ${surface.placement.x} rail, ${surface.placement.y}`;
  const here = surfaces.filter(
    (each) =>
      each.place !== undefined &&
      each.placement.x === surface.placement.x &&
      each.placement.y === surface.placement.y,
  );
  const at = here.findIndex((each) => each.id === surface.id);
  const below = here[at + 1];
  if (below) return `${slot}, above ${below.title}`;
  const above = here[at - 1];
  if (above) return `${slot}, below ${above.title}`;
  return slot;
}
