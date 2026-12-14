import type { CardAction } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { openedSection } from "@shared/integrations";
import { settingsPlaceOf } from "@shared/settingsPlaces";
import { pluginHost } from "../plugins/host";

/**
 * Where a card's button opens Settings, as its label on rest and focus says
 * it before the press (docs/card-authoring.md, "Actions and effects"): the
 * section, and the row when the shared list names it, such as "Settings ›
 * Integrations › Infinitary command". Undefined for a button that opens no
 * section of its own: a bare Settings, a task's browser, Wrapped, or Choose
 * folder.
 */
export function settingsPlaceWords(action: Pick<CardAction, "effect">): string | undefined {
  const effect = action.effect;
  if (effect?.kind !== "open" || effect.folder) return undefined;
  if (effect.target === "browser" || effect.target === "wrapped") return undefined;
  const section =
    effect.section ?? (effect.target === "settings" ? undefined : openedSection(effect));
  const label = section ? pluginHost.settingsSections.get(section)?.label : undefined;
  if (!section || !label) return undefined;
  const place = settingsPlaceOf(section, effect.item);
  return place
    ? m.settingsPlacePath({ section: label, setting: place.title() })
    : m.settingsPlaceSection({ section: label });
}
