import type { PanelMoveResult } from "../../../src/shared/personal/contracts";
import {
  PANEL_FILES_SHOW_ACTION,
  PANEL_INTEGRATIONS_ACTION,
  PANEL_SERVER_ACTION,
} from "../../../src/shared/plugins/frameDocument";
import {
  PANEL_CARD_ACTIONS,
  PANEL_CARD_VIEW_ACTIONS,
  PANEL_DRAFT_ACTION,
  PANEL_LINE_PEEK_ACTION,
  PANEL_OPEN_SETTINGS_ACTION,
  PANEL_POINT_ACTIONS,
} from "../../../src/shared/plugins/panelActionIds";
import { frameSettingsAction, PANEL_SETTINGS_ACTION, pageSettings } from "../../../src/renderer/src/plugins/panelSettingChange";
import { frameTasksAction, PANEL_TASKS_ACTIONS, panelTasks } from "../../../src/renderer/src/plugins/panelTasks";

/** The panel as native code hands it to its page (PanelWebView.swift), the part its actions are declared from. */
export type PhonePagePanel = {
  id: string;
  source: "yours" | "installed" | "app";
  title: string;
  reads: string[];
  moves: boolean;
  server: boolean;
  /**
   * The settings its grant names (`actions`) that live with the first mate, handed only while the computer takes a
   * panel's change from a view (`panel-settings-from-a-view`) and this phone may change; absent or empty for none.
   */
  settings?: string[];
};

/**
 * Whether the page was handed settings to change. Native code hands only the granted settings that live with the first
 * mate (`PhonePanel.grantedChanges`): a window's own look, layout or update belongs to a computer's window, and one that
 * stays with the first mate's computer is refused from every other device.
 */
export const changesSettings = (panel: PhonePagePanel) => (panel.settings?.length ?? 0) > 0;

/**
 * What a page of the panel may ask on the phone, from what it was granted, as `framePanelActions` declares it: the card
 * actions every panel has (`card.keep` on a card's own page), the pointing a panel that reads the board gets, the draft
 * and the Settings opening every panel has, its task moves and pins, the settings its grant names that live with the
 * first mate, its rail's two actions on its own page, its background work, the files that work kept on the captain's
 * own panel, and its integrations.
 */
export function panelPageActions(value: { panel: PhonePagePanel; card?: unknown }): string[] {
  const { panel, card } = value;
  return [
    ...(card ? PANEL_CARD_VIEW_ACTIONS : PANEL_CARD_ACTIONS),
    ...(panel.reads.includes("tasks.board") ? PANEL_POINT_ACTIONS : []),
    ...(panel.reads.includes("feed.recent") ? [PANEL_LINE_PEEK_ACTION] : []),
    PANEL_DRAFT_ACTION,
    PANEL_OPEN_SETTINGS_ACTION,
    ...(panel.moves ? PANEL_TASKS_ACTIONS : []),
    ...(changesSettings(panel) ? [PANEL_SETTINGS_ACTION] : []),
    ...(card ? [] : ["rail.summarize", "rail.show"]),
    ...(panel.server ? [PANEL_SERVER_ACTION] : []),
    // Only the captain's own panel keeps files, as on the desktop (`FramedPanelBody`).
    ...(panel.server && panel.source === "yours" ? [PANEL_FILES_SHOW_ACTION] : []),
    // The app's own panels call no integrations, as on the desktop (`FramedPanelBody`).
    ...(panel.source === "app" ? [] : [PANEL_INTEGRATIONS_ACTION]),
  ];
}

/**
 * A page's task moves, pins and setting changes, answered through the desktop's own `panelTasks` and `pageSettings`
 * and gated by `tapped`, the captain's own tap in this page: one made without it writes nothing and answers the
 * desktop's words. A move or pin names the panel on the task's record, except from one of the app's own, as on the
 * desktop. Answers undefined for an id that is none of these, or one the panel was not granted.
 */
export function phonePanelChanges(
  panel: PhonePagePanel,
  tapped: () => Promise<boolean>,
  send: (channel: string, args: unknown[]) => Promise<unknown>,
): (id: string, value: unknown) => Promise<unknown> | undefined {
  const tasks = frameTasksAction(panelTasks(
    { id: panel.id, title: panel.title, own: panel.source === "app" },
    tapped,
    // An empty review crosses the connection as null before the panel's name (`inf:task:run`).
    (taskId, op, review, from) =>
      send("inf:task:run", [taskId, op, review ?? null, ...(from ? [from] : [])]) as Promise<PanelMoveResult>,
    (taskId, pinned, from) => send("inf:task:pin", [taskId, pinned, ...(from ? [from] : [])]) as Promise<PanelMoveResult>,
  ));
  const settings = frameSettingsAction(pageSettings(
    { id: panel.id },
    tapped,
    (extensionId, action, to) => send("inf:plugins:settings:change", [extensionId, action, to]) as Promise<PanelMoveResult>,
  ));
  const changes = changesSettings(panel);
  return (id, value) => {
    if (panel.moves && (PANEL_TASKS_ACTIONS as readonly string[]).includes(id)) return tasks(id, value);
    if (changes && id === PANEL_SETTINGS_ACTION) return settings(value);
    return undefined;
  };
}
