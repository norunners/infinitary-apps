import * as m from "@shared/i18n/messages.generated";
import type { PanelMoveResult, PanelSettingChanges } from "@shared/personal/contracts";
import { actionNameSchema } from "@shared/plugins/manifest";
import { z } from "zod";

/**
 * A panel page's setting change, the checks every page shares
 * (docs/ui-plugins.md, "Changing settings"): a window's panel
 * (`panelSettings.ts`) and a phone's panel page (`panelHost.ts`) answer
 * `settings.change` here, each sending the change its own way. This module
 * holds no window state, so the phone's page bundles it alone.
 */

/** The id a panel's frame changes a setting through (`inf.action`). */
export const PANEL_SETTINGS_ACTION = "settings.change";

/** What `inf:plugins:settings:change` needs from the page's host. */
export type SettingChanger = (
  extensionId: string,
  action: string,
  value: Record<string, unknown>,
) => Promise<PanelMoveResult>;

const changeSchema = z.strictObject({
  action: actionNameSchema,
  value: z.record(z.string(), z.unknown()),
});

/**
 * `PanelProps.settings` for one page of `panel`. `gate` says the captain's
 * own click, key or tap is on this page now; without it the change writes
 * nothing and `change` is never called.
 */
export function pageSettings(
  panel: { id: string },
  gate: () => Promise<boolean>,
  change: SettingChanger,
): PanelSettingChanges {
  return {
    change: async (action, value) => {
      const parsed = changeSchema.safeParse({ action, value });
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new Error(`settings.change: ${issue?.path.join(".") || "change"}: ${issue?.message}`);
      }
      if (!(await gate())) return { ok: false, text: m.panelChangeNotAsked() };
      try {
        return await change(panel.id, parsed.data.action, parsed.data.value);
      } catch (caught) {
        return { ok: false, text: caught instanceof Error ? caught.message : String(caught) };
      }
    },
  };
}

/** The host's answer to a frame's `settings.change`: the value carries the call's arguments. */
export function frameSettingsAction(
  settings: PanelSettingChanges,
): (value: unknown) => Promise<PanelMoveResult> {
  return (value) => {
    const arg = (value ?? {}) as { action?: unknown; value?: unknown };
    return settings.change(arg.action as never, arg.value as Record<string, unknown>);
  };
}
