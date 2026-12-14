import {
  CREATE_PANEL_SLOT_ID,
  CREATE_PANEL_SLOT_PLACEMENT,
  showsCreatePanelSlot,
} from "@shared/createPanelSlot";
import { offForFocus, panelProjectsOf } from "@shared/panelProjects";
import {
  INSTALLED_PLUGIN_PREFIX,
  PERSONAL_PLUGIN_PREFIX,
  type PersonalExtensionView,
  type PersonalSnapshot,
} from "@shared/personal/manifest";
import {
  mountKindOf,
  ON_RAIL_STATES,
  PANEL_MOUNT_WHY_MAX,
  PANEL_MOUNTS_MAX,
  type PanelMount,
  type PanelMountKind,
  type PanelMounts,
  type RailsAway,
} from "@shared/personal/mounts";
import type { RailSide } from "@shared/plugins/manifest";
import { effectivePlacement, isPanelHidden, type Layout } from "@shared/preferences";
import { cutText } from "@shared/textCut";
import { heldProjectFocus, projectFocus } from "../app/projectFocus";
import { onRailFold, railsFolded } from "../app/shellLayout";
import { useShellStore } from "../app/store";
import { type PanelBodyState, panelBodies } from "../personal/panelBodies";
import type { SidePanelContribution } from "./contributions";
import { createPanelSlot } from "./createPanelSlotStore";
import type { PluginHost } from "./host";
import { panelRail, type RailSaid } from "./panelRail";
import { railFolds } from "./railFolds";
import { type RailRefusal, railRefusals, refusalKey } from "./railRefusals";
import type { RailRoom } from "./railRoom";
import { railStore } from "./railStore";

/**
 * The window's answer about its panels (docs/personal-panels.md, "Placed on
 * the rail"): for every panel it knows, whether it drew it, and if not why,
 * read from the same records the rails draw from - the registered panels,
 * the captain's layout, what each panel's own code said, what refused one,
 * how each of the captain's own bodies fared, what each rail folded or
 * gathered into its More row for room, and whether the rails themselves are
 * folded away or Settings is open. Sent to the core whenever
 * it changes, where a crewmate's `place_panel` waits on it and the
 * Firstmate's surfaces list reads it.
 */
export type MountFacts = {
  panels: readonly SidePanelContribution[];
  layout: Layout;
  /** The panels of the captain's and the ones he added, as the core's snapshot has them. */
  views: readonly PersonalExtensionView[];
  /** What refused a panel, by `refusalKey`. */
  refusals: ReadonlyMap<string, RailRefusal>;
  /** The runbooks' panels the core left off, as its snapshot names them (docs/runbooks.md, "Panels"). */
  runbookRefusals?: PersonalSnapshot["refused"];
  bodies: ReadonlyMap<string, PanelBodyState>;
  said: (id: string) => RailSaid;
  isCollapsed: (id: string) => boolean;
  /** What a rail's room ladder did, as `Rail.tsx` last measured it (./railFolds.ts). */
  room: (side: RailSide) => RailRoom;
  /** The create-your-own-panel slot: drawn, or why not. */
  slot: { shows: true } | { shows: false; why: string };
  /** Why the rails are out of sight right now, or null while they are on screen. */
  away?: RailsAway | null;
  /** The window's project focus that holds, or null at All projects (docs/project-focus.md). */
  focus?: string | null;
  /** Each project's name by id, as the board names it, for the focus's words. */
  projectNames?: ReadonlyMap<string, string>;
};

function cut(why: string): string {
  return why.length > PANEL_MOUNT_WHY_MAX ? `${cutText(why, PANEL_MOUNT_WHY_MAX - 3)}...` : why;
}

function versionOf(view: PersonalExtensionView | undefined): string | null {
  return view?.panel?.version ?? view?.frame?.version ?? null;
}

/** Why a registered panel has nothing on its rail: its compile, or its presence rule. */
function emptyWhy(view: PersonalExtensionView | undefined): string {
  // i18n-exempt: served to the crew (why a panel is not drawn)
  if (!view) return "it has nothing to show right now";
  if (view.error) return view.error.message;
  // i18n-exempt: served to the crew (why a panel is not drawn)
  if (!view.panel && !view.frame) return "it has no compiled panel";
  // i18n-exempt: served to the crew (why a panel is not drawn)
  return "its presence rule finds nothing to show (no data in the store key it names)";
}

/** Why the window's project focus keeps a panel off its rail, naming the projects by name. */
function focusWhy(facts: MountFacts, panelId: string, focus: string): string {
  const name = (id: string) => facts.projectNames?.get(id) ?? id;
  const shownIn = (panelProjectsOf(facts.layout, panelId) ?? []).map(name).join(", ");
  // i18n-exempt: served to the crew (why a panel is not drawn)
  return `the window is focused on ${name(focus)}, and the captain set this panel to show only in ${shownIn}; it is back on its rail at All projects or a focus on one of those`;
}

function kindOfPlugin(pluginId: string): PanelMountKind {
  if (pluginId.startsWith(PERSONAL_PLUGIN_PREFIX)) return "personal";
  if (pluginId.startsWith(INSTALLED_PLUGIN_PREFIX)) return "installed";
  return "app";
}

function mountOf(panel: SidePanelContribution, facts: MountFacts): PanelMount {
  const kind = kindOfPlugin(panel.pluginId);
  // The app's own panels are not in the core's snapshot; a panel of the
  // captain's sharing an app panel's id is not this one.
  const view =
    kind === "app"
      ? undefined
      : facts.views.find((entry) => entry.id === panel.id && mountKindOf(entry.source) === kind);
  const rail: RailSide = effectivePlacement(facts.layout, panel.id, panel.preferredPlacement).x;
  const base = { id: panel.id, kind, version: versionOf(view), rail };
  // A runbook's panel the core would not serve is refused, with its reason.
  if (view?.runbook && view.error)
    return { ...base, state: "refused", why: cut(view.error.message) };
  if (isPanelHidden(facts.layout, panel.id)) return { ...base, state: "hidden", why: null };
  const focus = facts.focus ?? null;
  if (focus !== null && offForFocus(facts.layout, panel.id, focus))
    return { ...base, state: "off", why: cut(focusWhy(facts, panel.id, focus)) };
  if (panel.source.get() === null) return { ...base, state: "off", why: cut(emptyWhy(view)) };
  const said = facts.said(panel.id);
  if (panel.rail?.decides === true && said.shown !== true) {
    // i18n-exempt: served to the crew (why a panel is not drawn)
    const why =
      said.shown === false
        ? `its own code has it off its rail${said.why ? `: ${said.why}` : ""}`
        : "its own code has not put it on its rail yet";
    return { ...base, state: "off", why: cut(why) };
  }
  // The captain's own panel's page says how its body fared (`panel.body`):
  // a body that stopped says so wherever it sits.
  const body = kind === "personal" ? facts.bodies.get(panel.id) : undefined;
  const current = body !== undefined && body.version === base.version;
  if (current && body.state === "stopped") return { ...base, state: "stopped", why: cut(body.why) };
  // Room comes after the panel's own word: a rail folds or gathers only a
  // panel it draws, and a header gathered into More is off the rail whatever
  // its collapse choice. A body out of sight is named by where it went, even
  // one whose frame has not drawn yet: an unseen frame may not draw until it
  // is shown again.
  const room = facts.room(rail);
  if (room.hidden.has(panel.id)) return { ...base, state: "gathered", why: null };
  if (facts.isCollapsed(panel.id)) return { ...base, state: "collapsed", why: null };
  if (room.folded.has(panel.id)) return { ...base, state: "folded", why: null };
  if (kind === "personal" && !current) return { ...base, state: "loading", why: null };
  return { ...base, state: "drawn", why: null };
}

/**
 * The window's whole answer: every panel it registered, refused, or keeps
 * in the slot, each named by its kind and id, since a refused panel of the
 * captain's and the app's panel holding its id share the id.
 */
export function readPanelMounts(facts: MountFacts): PanelMount[] {
  const mounts = facts.panels.map((panel) => mountOf(panel, facts));
  const named = new Set(mounts.map((mount) => refusalKey(mount.kind, mount.id)));
  // A panel the core has that no rail took: refused, with the refusal's words.
  for (const view of facts.views) {
    const kind = mountKindOf(view.source);
    const key = refusalKey(kind, view.id);
    if (named.has(key)) continue;
    named.add(key);
    mounts.push({
      id: view.id,
      kind,
      version: versionOf(view),
      state: "refused",
      rail: effectivePlacement(facts.layout, view.id, view.placement).x,
      // i18n-exempt: served to the crew (why a panel is not drawn)
      why: cut(facts.refusals.get(key)?.why ?? "the window did not mount it"),
    });
  }
  for (const [key, refusal] of facts.refusals) {
    if (named.has(key)) continue;
    named.add(key);
    mounts.push({
      id: refusal.id,
      kind: refusal.kind,
      version: null,
      state: "refused",
      rail: null,
      why: cut(refusal.why),
    });
  }
  // A runbook's panel the core left off is named beside any panel that
  // holds its id, by its runbook, so the answer says why it is missing, in
  // the room the answer has left after every other panel and the slot.
  const room = Math.max(0, PANEL_MOUNTS_MAX - mounts.length - 1);
  for (const refusal of (facts.runbookRefusals ?? []).slice(0, room)) {
    mounts.push({
      id: refusal.id,
      kind: "installed",
      version: null,
      state: "refused",
      rail: null,
      // i18n-exempt: served to the crew (why a panel is not drawn)
      why: cut(`${refusal.by}'s panel: ${refusal.why}`),
      runbook: refusal.runbook,
    });
  }
  const slotRail = effectivePlacement(
    facts.layout,
    CREATE_PANEL_SLOT_ID,
    CREATE_PANEL_SLOT_PLACEMENT,
  ).x;
  const slot = { id: CREATE_PANEL_SLOT_ID, kind: "app", version: null, rail: slotRail } as const;
  mounts.push(
    isPanelHidden(facts.layout, CREATE_PANEL_SLOT_ID)
      ? { ...slot, state: "hidden", why: null }
      : facts.slot.shows
        ? { ...slot, state: "drawn", why: null }
        : { ...slot, state: "off", why: facts.slot.why },
  );
  // The panel's state is what its rail holds; whether that rail is on
  // screen is the window's, so a crewmate told "drawn" also hears that the
  // captain cannot see it, and why.
  const away = facts.away;
  if (!away) return mounts;
  return mounts.map((mount) => (ON_RAIL_STATES.has(mount.state) ? { ...mount, away } : mount));
}

/** Settings draws no rails (App.tsx); otherwise they are away while folded. */
function awayNow(): RailsAway | null {
  if (useShellStore.getState().view === "settings") return "settings";
  return railsFolded() ? "folded" : null;
}

function slotNow(layout: Layout): MountFacts["slot"] {
  const thirdCrewmateDoneAt = useShellStore.getState().firstRun?.thirdCrewmateDoneAt;
  const { panelsOn, ownPanel } = createPanelSlot.facts();
  const hidden = isPanelHidden(layout, CREATE_PANEL_SLOT_ID);
  if (showsCreatePanelSlot({ thirdCrewmateDoneAt, panelsOn, ownPanel, hidden })) {
    return { shows: true };
  }
  // i18n-exempt: served to the crew (why a panel is not drawn)
  if (!panelsOn) return { shows: false, why: "the captain's own panels are switched off" };
  if (ownPanel !== false)
    return {
      shows: false,
      // i18n-exempt: served to the crew (why a panel is not drawn)
      why: "it shows only until the captain has a panel of their own",
    };
  // i18n-exempt: served to the crew (why a panel is not drawn)
  return { shows: false, why: "it shows once their third task has finished" };
}

let views: readonly PersonalExtensionView[] = [];
let runbookRefusals: PersonalSnapshot["refused"];
const viewListeners = new Set<() => void>();

/** The panels the core's newest snapshot carries, which the answer names even when no rail took one. */
export function noteMountSnapshot(snapshot: PersonalSnapshot): void {
  views = snapshot.extensions;
  runbookRefusals = snapshot.refused;
  for (const listener of [...viewListeners]) listener();
}

export type PanelMountsApi = { reportMounts: (mounts: PanelMounts) => Promise<unknown> };

/**
 * Sends the window's answer whenever any record it reads changes, once per
 * change of the answer itself, coalesced to one send per task. Returns the
 * stop function.
 */
export function startPanelMounts(
  host: PluginHost,
  api: PanelMountsApi | undefined = window.infinitary?.plugins?.personal,
): () => void {
  if (!api?.reportMounts) return () => {};
  let last = "";
  let queued = false;
  let stopped = false;
  const send = () => {
    queued = false;
    if (stopped) return;
    const layout = railStore.layout();
    const panels = readPanelMounts({
      panels: host.sidePanels.list(),
      layout,
      views,
      runbookRefusals,
      refusals: railRefusals.list(),
      bodies: panelBodies.list(),
      said: (id) => panelRail.get(id),
      isCollapsed: (id) => railStore.isCollapsed(id),
      room: (side) => railFolds.of(side),
      slot: slotNow(layout),
      away: awayNow(),
      focus: heldProjectFocus(),
      projectNames: projectFocus.state().projectNames,
    });
    const text = JSON.stringify(panels);
    if (text === last) return;
    last = text;
    // A window the core does not take the answer from (a view of another
    // Mac) is simply not heard; the rails are unaffected.
    void api.reportMounts({ panels }).catch(() => {});
  };
  const changed = () => {
    if (queued || stopped) return;
    queued = true;
    queueMicrotask(send);
  };
  // Each panel's own source moves its presence without a registration.
  let sources: (() => void)[] = [];
  const follow = () => {
    for (const off of sources) off();
    sources = host.sidePanels.list().map((panel) => panel.source.subscribe(changed));
    changed();
  };
  viewListeners.add(changed);
  const offs = [
    host.sidePanels.subscribe(follow),
    railStore.subscribe(changed),
    projectFocus.subscribe(changed),
    railFolds.subscribe(changed),
    railRefusals.subscribe(changed),
    panelBodies.subscribe(changed),
    panelRail.subscribe(changed),
    createPanelSlot.subscribe(changed),
    useShellStore.subscribe((state, before) => {
      if (
        state.firstRun?.thirdCrewmateDoneAt !== before.firstRun?.thirdCrewmateDoneAt ||
        state.view !== before.view
      )
        changed();
    }),
    onRailFold(changed),
  ];
  follow();
  return () => {
    stopped = true;
    viewListeners.delete(changed);
    for (const off of [...offs, ...sources]) off();
  };
}
