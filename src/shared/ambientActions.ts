import { z } from "zod";
import type { ActionLine } from "./actions";
import {
  findOwnStyle,
  noOwnStyle,
  type OwnStyle,
  ownStyleFaults,
  ownStyleId,
  ownStyleSchema,
} from "./ambientOwn";
import { englishOf, type Said, type SaidPart, said, saidPart } from "./i18n/said";
import type { OwnList } from "./ownList";
import {
  AMBIENT_STYLES,
  type AmbientStyle,
  type Appearance,
  ambientStyleIn,
  ambientStyleSchema,
  ambientVolumeSchema,
  DEFAULT_AMBIENT_STYLE,
  DEFAULT_AMBIENT_VOLUME,
} from "./preferences";
import { ambientMusicValue, ambientOwnStylesValue } from "./settingValues";

/**
 * Each shipped style by the name Settings and the sound button show it under
 * (`STYLE_WORDS`), so a saved id such as cold-sleep reads as that name.
 */
const SHIPPED_STYLE_SAID = {
  "deep-drift": saidPart("settingsSoundStyleDeepDrift"),
  "star-cruise": saidPart("settingsSoundStyleStarCruise"),
  "cold-sleep": saidPart("settingsSoundStyleColdSleep"),
  "quiet-cove": saidPart("settingsSoundStyleQuietCove"),
  "tavern-embers": saidPart("settingsSoundStyleTavernEmbers"),
  "moonlit-deck": saidPart("settingsSoundStyleMoonlitDeck"),
  "harbor-dawn": saidPart("settingsSoundStyleHarborDawn"),
  "fair-winds": saidPart("settingsSoundStyleFairWinds"),
  "wayfinder-night": saidPart("settingsSoundStyleWayfinderNight"),
  "island-morning": saidPart("settingsSoundStyleIslandMorning"),
} satisfies Record<AmbientStyle, SaidPart>;

/**
 * The music's value as its Activity line reads it: the value the first mate
 * reads, with an own style's saved name, which that value leaves out.
 */
export function ambientMusicTrailValue(value: Record<string, unknown>, current: unknown) {
  const own = (current as Appearance | null)?.ambientOwnStyles?.find(
    (style) => style.id === value.style,
  );
  return own ? { ...value, styleName: own.name } : value;
}

/**
 * The music's Activity line as a fact (docs/i18n.md, "Saved facts"), led by
 * who changed it and naming the computer whose window it changed: a shipped
 * style by its catalog name, an own style by its saved name, else its id.
 */
function ambientMusicSaid(
  v: Record<string, unknown>,
  lead: { who: string | SaidPart; computer?: string },
): Said {
  const id = String(v.style);
  const style =
    (v.styleName as string | undefined) ??
    (Object.hasOwn(SHIPPED_STYLE_SAID, id) ? SHIPPED_STYLE_SAID[id as AmbientStyle] : id);
  const fills = { who: lead.who, volume: String(v.volume), style };
  if (lead.computer !== undefined) {
    const there = { ...fills, computer: lead.computer };
    return v.on ? said("feedAmbientMusicOnThere", there) : said("feedAmbientMusicOffThere", there);
  }
  return v.on ? said("feedAmbientMusicOn", fills) : said("feedAmbientMusicOff", fills);
}

/** The ambient music's lines in the app action catalog (docs/ambient-music.md). */
export const ambientLines = {
  "ambient-music": {
    fields: ["ambientMusic", "ambientPaused", "ambientVolume", "ambientStyle"],
    // Playing or stopping clears a pause an older build saved; a volume or style only when named.
    sets: (v) => [
      "ambientMusic",
      "ambientPaused",
      ...(v.volume === undefined ? [] : ["ambientVolume"]),
      ...(v.style === undefined ? [] : ["ambientStyle"]),
    ],
    area: "appearance",
    tier: "asked",
    change: "inf:settings:appearance:set",
    current: "inf:settings:appearance:get",
    value: z.strictObject({
      on: z.boolean(),
      volume: ambientVolumeSchema.optional(),
      style: ambientStyleSchema.optional(),
    }),
    line: `Play or stop the ambient music when asked, optionally at a volume of 0-100 percent and in one of its styles (${AMBIENT_STYLES.join(", ")}; ${DEFAULT_AMBIENT_STYLE} is the default; the app names cold-sleep Infinitary) or one of the person's own by its id (ambient-own-style): calm music made on the computer that follows the crew. on true plays it and on false stops it, as its sound button and its Settings switch do.`,
    toRequest: (v, current) => {
      const look = current as Appearance;
      const style = v.style as string | undefined;
      if (style !== undefined && ambientStyleIn(style, look.ambientOwnStyles) !== style)
        throw new Error(
          `No style ${style}. Styles: ${[...AMBIENT_STYLES, ...(look.ambientOwnStyles ?? []).map((own) => own.id)].join(", ")}.`,
        );
      return [
        {
          ...look,
          ambientMusic: v.on,
          ambientPaused: false,
          ambientVolume:
            (v.volume as number | undefined) ?? look.ambientVolume ?? DEFAULT_AMBIENT_VOLUME,
          ...(style === undefined ? {} : { ambientStyle: style }),
        },
      ];
    },
    readValue: ambientMusicValue,
    done: (v) =>
      v.style
        ? englishOf(ambientMusicSaid(v, { who: "" }))
        : `ambient music ${v.on ? "on" : "off"}, volume ${v.volume}%`,
    doneSaid: (v, lead) => (v.style ? ambientMusicSaid(v, lead) : undefined),
  },
  // A person's own ambient styles (docs/ambient-music.md, "Your own styles"),
  // one list every computer's window shows. The style is settings the app
  // checks here, never code; the window balances its loudness, so a level
  // written here is only a starting mix.
  "ambient-own-style": {
    fields: ["styles"],
    area: "appearance",
    tier: "asked",
    change: "inf:settings:own-list:set",
    current: "inf:settings:own-list:get",
    value: z.strictObject({
      save: ownStyleSchema
        .optional()
        .describe("A style to save under its name, replacing one of that name"),
      remove: z.string().min(1).max(40).optional().describe("A saved style's name or id to remove"),
    }),
    line: `Write the ambient music a person describes as their own style, or remove one, when asked. Saving keeps it under its name in the one list of own styles every computer's window shows, and saving under a saved style's name changes that style; removing takes it off every computer, and a window playing it plays the default. Saving does not play it: to play it, use ambient-music with its id as style, at the window the person asked from. It is original music for the app's own instruments in the mood asked for, never a copy of a named song. The instruments make tones, sea waves, soft rain and wind; they cannot make voices singing words, recorded instruments or sounds such as birds, so when asked for those say so and offer the nearest the app can play. Start from a shipped style with like and change only what the words name, or write every field. The current value names the saved styles; to change one, read it whole with app_state read ambient.own-style and save it changed. The app sets each layer's loudness itself.`,
    toRequest: (v, current) => {
      const list = current as OwnList;
      const saved = list.styles;
      const save = v.save as OwnStyle | undefined;
      const remove = v.remove as string | undefined;
      const oneOf = () => new Error("Give save or remove, one of them.");
      if (save && remove !== undefined) throw oneOf();
      if (save) {
        const faults = ownStyleFaults(save);
        if (faults.length > 0)
          throw new Error(`The style was not saved, and nothing changed. ${faults.join(" ")}`);
        const id = ownStyleId(save.name);
        const at = saved.findIndex((own) => own.id === id);
        const styles =
          at === -1
            ? [...saved, { ...save, id }]
            : saved.map((own, i) => (i === at ? { ...save, id } : own));
        return [{ ...list, styles }];
      }
      if (remove === undefined) throw oneOf();
      const gone = findOwnStyle(saved, remove);
      if (!gone) throw new Error(noOwnStyle(remove, saved));
      return [{ ...list, styles: saved.filter((own) => own !== gone) }];
    },
    readValue: ambientOwnStylesValue,
    // The value names the styles alone, so a style saved again under its name
    // reads the same before and after: the trail compares the whole styles,
    // each read back through the list's schema, which writes keys in one order.
    trailOf: (_args, result, before) =>
      JSON.stringify((before as OwnList | null)?.styles ?? []) ===
      JSON.stringify((result as OwnList).styles)
        ? null
        : ambientOwnStylesValue(result),
    // The Activity line reads the value as it stands after the change.
    done: (v) => {
      const names = ((v.saved ?? []) as { name: string }[]).map((own) => own.name);
      return names.length > 0
        ? `your own ambient styles: ${names.join(", ")}`
        : "no own ambient styles saved";
    },
  },
} as const satisfies Record<string, ActionLine>;
