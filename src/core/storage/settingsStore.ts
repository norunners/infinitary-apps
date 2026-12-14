import {
  type AllowanceReaderOfferState,
  type AllowanceReaderOffers,
  allowanceReaderOffersSchema,
} from "@shared/allowanceReader";
import { ownStylesSchema } from "@shared/ambientOwn";
import { type ApprovalMode, approvalModeSchema, DEFAULT_APPROVAL_MODE } from "@shared/approvalMode";
import { colorThemeSchema } from "@shared/colorThemes";
import { type CostLimit, costLimitSchema, DEFAULT_COST_LIMIT } from "@shared/costLimit";
import {
  DEFAULT_DECISIONS,
  type DecisionModelId,
  type DecisionRefusals,
  type DecisionsSettings,
  decisionModelIdSchema,
  decisionRefusalsSchema,
  decisionsSettingsSchema,
} from "@shared/decisions";
import { type DecisionUseSwitches, decisionUseSwitchesSchema } from "@shared/decisionUses";
import {
  DEFAULT_DICTATION,
  type DictationKey,
  type DictationSettings,
  dictationSettingsSchema,
} from "@shared/dictation";
import { EMPTY_FIRST_RUN, type FirstRunRecord, firstRunRecordSchema } from "@shared/firstRun";
import { fontChoicesSchema } from "@shared/fonts";
import {
  approvedHookSchema,
  type SavedHooks,
  savedHooksSchema,
  writtenHookSchema,
} from "@shared/hooks";
import type { ImageGenerationChoice, ImageGenerationRow } from "@shared/imageGeneration";
import {
  DEFAULT_KEPT_FILES_LENGTH,
  type KeptFilesLength,
  type KeptFilesThere,
  keptFilesLengthSchema,
  keptFilesThereSchema,
} from "@shared/keptFiles";
import { readSavedKeymap, type SavedKeymap, type SavedKeymapRead } from "@shared/keymap";
import {
  DEFAULT_LOCAL_ORCHESTRATOR_SETTING,
  type LocalOrchestratorSetting,
  localOrchestratorSettingSchema,
} from "@shared/localOrchestrator";
import {
  EMPTY_MODEL_SLOTS,
  type ModelSlotsState,
  modelSlotsStateSchema,
  type SavedServedStarters,
  type ServedBaselines,
  savedServedStartersSchema,
  servedBaselinesSchema,
} from "@shared/modelSlots";
import { type OfferDecline, offerDeclinesSchema } from "@shared/offerAnswers";
import { ownColorThemesSchema } from "@shared/ownColorThemes";
import type { OwnList, OwnListChange } from "@shared/ownList";
import {
  type Appearance,
  ambientStyleSchema,
  ambientVolumeSchema,
  appearanceSchema,
  DEFAULT_AMBIENT_VOLUME,
  DEFAULT_APPEARANCE,
  DEFAULT_LAYOUT,
  DEFAULT_PERSONAL_PANELS,
  foldAmbientPause,
  joinSize,
  type Layout,
  languageChoiceSchema,
  layoutSchema,
  type PersonalPanels,
  panelArrangementSchema,
  panelProjectsSchema,
  personalPanelsSchema,
  splitSize,
  themeSchema,
} from "@shared/preferences";
import {
  type PiModelRefView,
  piModelRefViewSchema,
  type RoutingSettings,
  routingSettingsSchema,
} from "@shared/quota";
import {
  type ReleaseTrackingRecord,
  releaseTrackingSchema,
  UNKNOWN_RELEASE_TRACKING,
} from "@shared/releaseTracking";
import { DEFAULT_SHARING, type Sharing, sharingSchema } from "@shared/sharing";
import { DEFAULT_SUMMARY_POINT, type SummaryPoint, summaryPointSchema } from "@shared/summaryPoint";
import { tagCheckReachSchema } from "@shared/tagCheck";
import {
  isSearchService,
  type SearchService,
  searchServiceSchema,
  type WebSearchChoice,
  type WebSearchRow,
} from "@shared/webSearch";
import { usageWrappedSavedSchema } from "@shared/wrappedPicture";
import { z } from "zod";
import { runbookStateSchema } from "../../shared/runbooks";
import { type SeatDigestEntry, seatDigestEntrySchema } from "../orchestrator/seatDigest";
import type { AppDatabase } from "./db";

const personalSeenSchema = z.object({ version: z.string(), since: z.number() });

const dockSchema = z.object({ showInDock: z.boolean() });

const projectsFolderSchema = z.object({ path: z.string().min(1) });

const firstmateMovedFromSchema = z.object({
  providerId: z.string(),
  accountId: z.string(),
  class: z.enum(["signed_out", "no_headroom", "refused", "client", "unavailable"]),
  offered: z.boolean().optional(),
});

/** A check of existing tasks kept across a restart (`getTagCheck`). */
const savedTagCheckSchema = z.strictObject({
  projectId: z.string().min(1),
  reach: tagCheckReachSchema,
  tagIds: z.array(z.string().min(1)).min(1).nullable(),
  at: z.number().finite(),
  total: z.number().int().nonnegative(),
});
export type SavedTagCheck = z.infer<typeof savedTagCheckSchema>;

export type FirstmateMovedFrom = z.infer<typeof firstmateMovedFromSchema>;

const firstmatePausedSchema = z.object({
  accountId: z.string(),
  class: z.enum(["signed_out", "no_headroom", "refused", "client", "unavailable"]),
  move: z.string().optional(),
});
export type FirstmatePaused = z.infer<typeof firstmatePausedSchema>;

/** What one launch left behind for the next one to read (Step 5). */
export const launchRecordSchema = z.object({
  /** True while a launch has not settled; a launch that finds it true is after a crash. */
  pending: z.boolean(),
  /** Consecutive launches that ended before settling. */
  earlyCrashes: z.number().int().min(0),
});
export type LaunchRecord = z.infer<typeof launchRecordSchema>;

/** The `panel-arrangement` row: where every panel sits, and the last More pick. */
const panelArrangementRowSchema = z.strictObject({
  arrangement: panelArrangementSchema,
  morePick: z.string().min(1).max(64).optional(),
});

/** The `panel-projects` row: the projects each panel shows in (`src/shared/panelProjects.ts`). */
const panelProjectsRowSchema = z.strictObject({ panels: panelProjectsSchema });

/** The `card-maximize` row: whether Keep cards maximized is on, and whether cards are maximized now. */
const cardMaximizeRowSchema = z.strictObject({
  keep: z.boolean(),
  maximized: z.boolean(),
});

/** The `language` row: the language the captain chose (docs/i18n.md, "The language choice"). */
const languageRowSchema = z.strictObject({ language: languageChoiceSchema });

/** The `usage-wrapped` row: the Wrapped view's last options (docs/usage.md, "Wrapped"). */
const usageWrappedRowSchema = z.strictObject({ choices: usageWrappedSavedSchema });

/** The `usage-wrapped-opened` row: the local day Wrapped last opened (docs/usage.md, "The December door"). */
const usageWrappedOpenedRowSchema = z.strictObject({
  on: appearanceSchema.shape.usageWrappedOpened.unwrap(),
});

/** The `fonts` row: the fonts the captain chose (docs/fonts.md). */
const fontsRowSchema = z.strictObject({ fonts: fontChoicesSchema });

/** The `ambient-music` row: the ambient music's switch and volume (docs/ambient-music.md). */
const ambientMusicRowSchema = z.strictObject({ on: z.boolean(), volume: ambientVolumeSchema });

/** The `ambient-style` row: which style the ambient music plays (docs/ambient-music.md). */
const ambientStyleRowSchema = z.strictObject({ style: ambientStyleSchema });
/** The `ambient-own-styles` row: the person's own styles (docs/ambient-music.md, "Your own styles"). */
const ambientOwnRowSchema = z.strictObject({ styles: ownStylesSchema });
/**
 * The `color-theme` row: the chosen color theme and the base it was chosen on
 * (docs/themes.md). The base is kept beside it because an older build writes
 * only the `appearance` row: a base that no longer matches is its switch.
 */
const colorThemeRowSchema = z.strictObject({ theme: colorThemeSchema, base: themeSchema });
/**
 * The `web-search` row: the switches of the plan rows and Exa Free, the
 * value part 3 of the Web search list wrote. A build without added services
 * rewrites it whole, so the services live under a row of their own; a row's
 * switch a newer build adds stays as written.
 */
const savedWebSearchSchema = z.looseObject({
  codex: z.boolean().optional(),
  claude: z.boolean().optional(),
  exa: z.boolean().optional(),
});
type SavedWebSearch = z.infer<typeof savedWebSearchSchema>;

/** The `image-generation` row: each row's switch, kept loose so a newer build's rows stay. */
const savedImageGenerationSchema = z.looseObject({
  codex: z.boolean().optional(),
  grok: z.boolean().optional(),
});

/**
 * An added search service as saved under `web-search-services`: its key's
 * Secrets reference (never the key), its switch when turned off and whether
 * the service last refused the key. `service` is read as any name, so a
 * service a newer build added keeps its place, switch and key here.
 */
const savedServiceSchema = z.looseObject({
  service: z.string().min(1),
  ref: z.string().min(1),
  allowed: z.literal(false).optional(),
  refused: z.literal(true).optional(),
});
type SavedService = z.infer<typeof savedServiceSchema>;
/** Each entry is read on its own, so one a newer build writes in another shape hides no other. */
const savedServicesSchema = z.looseObject({ services: z.array(z.unknown()) });
const readService = (entry: unknown): SavedService | undefined => {
  const parsed = savedServiceSchema.safeParse(entry);
  return parsed.success ? parsed.data : undefined;
};
export type SavedSearchService = { service: SearchService; ref: string; refused?: true };

/**
 * The `decision-keys` row: each native decision model's key as its Secrets
 * reference, never the key (docs/decision-models.md, "Egress and opt-in").
 * A model a newer build added keeps its reference here as written.
 */
const savedDecisionKeysSchema = z.looseObject({ keys: z.record(z.string(), z.unknown()) });

/** The `own-color-themes` row: the person's own color themes (docs/themes.md, "Your own themes"). */
const ownColorThemesRowSchema = z.strictObject({ themes: ownColorThemesSchema });

export class SettingsStore {
  private projection: Map<string, unknown> | undefined;

  /** Share validated settings only for one synchronous derived read. */
  readProjection<T>(read: () => T): T {
    if (this.projection) return read();
    this.projection = new Map();
    try {
      return read();
    } finally {
      this.projection = undefined;
    }
  }

  private projected<T>(key: string, read: () => T): T {
    if (this.projection?.has(key)) return this.projection.get(key) as T;
    const value = read();
    this.projection?.set(key, value);
    return value;
  }

  /** Learned points per listed-price dollar, keyed by login pool and window (INF-443). */
  getAllowancePrices(): Record<string, number> {
    const parsed = z
      .record(z.string(), z.number().positive().finite())
      .safeParse(this.get("allowance-prices"));
    return parsed.success ? parsed.data : {};
  }

  setAllowancePrices(prices: Record<string, number>): void {
    this.set("allowance-prices", prices);
  }

  /** The first mate's reader offers by account id (docs/quota.md, "Offering a reader"). */
  allowanceReaderOffers(): AllowanceReaderOffers {
    const parsed = allowanceReaderOffersSchema.safeParse(this.get("allowance-reader-offers"));
    return parsed.success ? parsed.data : {};
  }

  setAllowanceReaderOffer(accountId: string, state: AllowanceReaderOfferState, at: number): void {
    this.set("allowance-reader-offers", {
      ...this.allowanceReaderOffers(),
      [accountId]: { state, at },
    });
  }

  constructor(
    private readonly db: AppDatabase,
    /**
     * The dictation key until the person picks one: right ⌥ on a Mac, right
     * Ctrl on Linux, where right Alt types accents (src/shared/platform.ts,
     * `desktopConventions`). The core passes its host's.
     */
    private readonly dictationKey: DictationKey = DEFAULT_DICTATION.key,
  ) {}

  private has(key: string): boolean {
    return this.db.prepare("SELECT 1 FROM settings WHERE key = ?").get(key) !== undefined;
  }

  private get(key: string): unknown {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
      | { value: string }
      | undefined;
    if (!row) return undefined;
    try {
      return JSON.parse(row.value);
    } catch {
      return undefined;
    }
  }

  private set(key: string, value: unknown): void {
    this.projection?.delete(key);
    this.db
      .prepare(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(key, JSON.stringify(value));
  }

  private remove(key: string): void {
    this.projection?.delete(key);
    this.db.prepare("DELETE FROM settings WHERE key = ?").run(key);
  }

  fseventsdRestartPending(deviceId: string | null): string | undefined {
    const value = this.get(`file-events:pending:${deviceId ?? "home"}`);
    return typeof value === "string" ? value : undefined;
  }

  setFseventsdRestartPending(deviceId: string | null, incident?: string): void {
    const key = `file-events:pending:${deviceId ?? "home"}`;
    if (incident === undefined) this.remove(key);
    else this.set(key, incident);
  }

  fseventsdAutoNoted(deviceId: string | null): number | undefined {
    const value = this.get(`file-events:auto-noted:${deviceId ?? "home"}`);
    return typeof value === "number" ? value : undefined;
  }

  setFseventsdAutoNoted(deviceId: string | null, at: number): void {
    this.set(`file-events:auto-noted:${deviceId ?? "home"}`, at);
  }

  /** The computers whose last reading named their automatic restart on, by name. */
  fseventsdOptedIn(): { computerId: string | null; name: string }[] {
    const value = this.get("file-events:opted-in");
    if (!Array.isArray(value)) return [];
    return value.flatMap((entry) =>
      entry &&
      typeof entry === "object" &&
      typeof entry.name === "string" &&
      (entry.computerId === null || typeof entry.computerId === "string")
        ? [{ computerId: entry.computerId as string | null, name: entry.name as string }]
        : [],
    );
  }

  setFseventsdOptedIn(computerId: string | null, name?: string): void {
    const rest = this.fseventsdOptedIn().filter((entry) => entry.computerId !== computerId);
    const next = name === undefined ? rest : [...rest, { computerId, name }];
    if (next.length === 0) this.remove("file-events:opted-in");
    else this.set("file-events:opted-in", next);
  }

  getRoutingSettings(): RoutingSettings {
    return this.projected("routing", () => {
      const parsed = routingSettingsSchema.safeParse(this.get("routing"));
      return parsed.success
        ? { ...parsed.data, dynamicRouting: true }
        : { dynamicRouting: true, pins: [] };
    });
  }

  setRoutingSettings(settings: RoutingSettings): void {
    if (!settings.dynamicRouting) return; // A legacy client cannot turn routing off.
    const current = this.getRoutingSettings();
    const dormant = current.dormantPins;
    if (dormant?.length && settings.dormantPins === undefined) return;
    const dormantPins = settings.dormantPins?.length === 0 ? undefined : dormant;
    this.set("routing", {
      dynamicRouting: true,
      pins: settings.pins,
      ...(dormantPins?.length ? { dormantPins } : {}),
    });
  }

  /**
   * The install's model-slot record. An offering absent from `assignments`
   * is off; an offering absent from `seen` has never been seeded.
   */
  getModelSlots(): ModelSlotsState {
    return this.projected("model-slots", () => {
      const parsed = modelSlotsStateSchema.safeParse(this.get("model-slots"));
      return parsed.success ? parsed.data : { ...EMPTY_MODEL_SLOTS, assignments: {}, seen: [] };
    });
  }

  setModelSlots(state: ModelSlotsState): void {
    this.set("model-slots", state);
  }

  /** The last successful catalog read per account (docs/model-lists.md). */
  getServedBaselines(): ServedBaselines {
    const parsed = servedBaselinesSchema.safeParse(this.get("served-baselines"));
    return parsed.success ? parsed.data : {};
  }

  setServedBaselines(baselines: ServedBaselines): void {
    this.set("served-baselines", baselines);
  }

  /** The served starter list as last read (docs/model-lists.md), or none. */
  getServedStarters(): SavedServedStarters | null {
    const parsed = savedServedStartersSchema.safeParse(this.get("served-starters"));
    return parsed.success ? parsed.data : null;
  }

  setServedStarters(saved: SavedServedStarters): void {
    this.set("served-starters", saved);
  }

  /**
   * Which model answers typed decisions, and whether a native one's egress
   * is on (S7, `src/shared/decisions.ts`). Absent - every install before
   * S7, and every fresh one - is the adapter's own walk over the cheapest
   * slotted model, which is what the app already did. The KEY is not here:
   * it lives in its own 0700 store, so this row carries no secret.
   */
  getDecisions(): DecisionsSettings {
    const parsed = decisionsSettingsSchema.safeParse(this.get("decisions"));
    return parsed.success ? parsed.data : DEFAULT_DECISIONS;
  }

  private readonly decisionListeners = new Set<() => void>();
  /** Hears every change to the decisions row or the use switches. */
  onDecisionsChanged(listener: () => void): () => void {
    this.decisionListeners.add(listener);
    return () => this.decisionListeners.delete(listener);
  }

  setDecisions(decisions: DecisionsSettings): void {
    this.set("decisions", decisions);
    this.decisionsChanged();
  }

  /**
   * The person's decision model use switches (`src/shared/decisionUses.ts`),
   * a row of their own so an older build reading the decisions row never
   * meets a field it does not know. Absent or unreadable: every use at its
   * kind's default.
   */
  getDecisionUses(): DecisionUseSwitches {
    const parsed = decisionUseSwitchesSchema.safeParse(this.get("decision-uses"));
    return parsed.success ? parsed.data : {};
  }

  setDecisionUses(switches: DecisionUseSwitches): void {
    this.set("decision-uses", switches);
    this.decisionsChanged();
  }

  /**
   * The provider decision models whose test question was refused on this
   * home (`src/shared/decisions.ts`), a row of its own for the same reason as
   * the use switches. Absent or unreadable: none.
   */
  getDecisionRefusals(): DecisionRefusals {
    const parsed = decisionRefusalsSchema.safeParse(this.get("decision-refusals"));
    return parsed.success ? parsed.data : {};
  }

  setDecisionRefusals(refusals: DecisionRefusals): void {
    this.set("decision-refusals", refusals);
    this.decisionsChanged();
  }

  /**
   * The Secrets reference of each native decision model's key this build
   * knows; a value it cannot read names none.
   */
  getDecisionKeys(): Partial<Record<DecisionModelId, string>> {
    const keys = this.savedDecisionKeys() ?? {};
    return Object.fromEntries(
      Object.entries(keys).filter(
        ([id, ref]) =>
          decisionModelIdSchema.safeParse(id).success && typeof ref === "string" && ref.length > 0,
      ),
    );
  }

  /**
   * Every reference the row names, a newer build's models included, or
   * undefined when the row or any entry in it cannot be read, so Secrets
   * forgets no key it may name.
   */
  readDecisionKeys(): string[] | undefined {
    const keys = this.savedDecisionKeys();
    if (!keys) return undefined;
    const refs = Object.values(keys);
    return refs.every((ref): ref is string => typeof ref === "string" && ref.length > 0)
      ? refs
      : undefined;
  }

  /**
   * Names `ref` as the model's key, or none. A row it cannot read is never
   * written over, since it may name keys in Secrets.
   */
  setDecisionKey(id: DecisionModelId, ref: string | undefined): void {
    const keys = this.savedDecisionKeys();
    if (!keys) throw new Error("The saved decision model keys cannot be read.");
    const parsed = savedDecisionKeysSchema.safeParse(this.get("decision-keys"));
    const { [id]: _was, ...others } = keys;
    this.set("decision-keys", {
      ...(parsed.success ? parsed.data : {}),
      keys: ref ? { ...others, [id]: ref } : others,
    });
  }

  /** The saved references as written, or undefined when the row cannot be read. */
  private savedDecisionKeys(): Record<string, unknown> | undefined {
    if (!this.has("decision-keys")) return {};
    const parsed = savedDecisionKeysSchema.safeParse(this.get("decision-keys"));
    return parsed.success ? parsed.data.keys : undefined;
  }

  private decisionsChanged(): void {
    for (const listener of this.decisionListeners) {
      try {
        listener();
      } catch {
        console.warn("[settings] decision observer failed");
      }
    }
  }

  /**
   * The captain's presentation choices (src/shared/preferences.ts). Held
   * here, not in the window, so they survive a relaunch with a fresh window
   * profile and are readable by anything but the renderer.
   */
  getAppearance(): Appearance {
    const parsed = appearanceSchema.safeParse(this.get("appearance"));
    let appearance = parsed.success ? parsed.data : DEFAULT_APPEARANCE;
    if (parsed.success && !this.has("wash-opacity-v2")) {
      // The old slider was a percentage of 78% opacity. The old default
      // (100) now follows the accepted 20% look; preserve other deliberate
      // strengths as their approximate visual opacity.
      const oldStrength = parsed.data.washStrength ?? 100;
      const converted = {
        ...parsed.data,
        washStrength: oldStrength === 100 ? 20 : Math.round(oldStrength * 0.78),
      };
      this.set("appearance", converted);
      this.set("wash-opacity-v2", true);
      appearance = converted;
    }
    if (!this.has("wash-default-zero-v1")) {
      if (appearance.washStrength === 20) {
        appearance = { ...appearance, washStrength: 0 };
        this.set("appearance", appearance);
      }
      this.set("wash-default-zero-v1", true);
    }
    // 0% left the window unreadable over a bright desktop; everyone at 0%
    // moves to the 40% default once, and a 0% chosen afterwards stays.
    if (!this.has("wash-default-forty-v1")) {
      if (appearance.washStrength === 0) {
        appearance = { ...appearance, washStrength: 40 };
        this.set("appearance", appearance);
      }
      this.set("wash-default-forty-v1", true);
    }
    const maximize = cardMaximizeRowSchema.safeParse(this.get("card-maximize"));
    const language = languageRowSchema.safeParse(this.get("language"));
    const fonts = fontsRowSchema.safeParse(this.get("fonts"));
    const wrapped = usageWrappedRowSchema.safeParse(this.get("usage-wrapped"));
    const opened = usageWrappedOpenedRowSchema.safeParse(this.get("usage-wrapped-opened"));
    const ambient = ambientMusicRowSchema.safeParse(this.get("ambient-music"));
    const style = ambientStyleRowSchema.safeParse(this.get("ambient-style"));
    const own = ambientOwnRowSchema.safeParse(this.get("ambient-own-styles"));
    const color = colorThemeRowSchema.safeParse(this.get("color-theme"));
    const ownThemes = ownColorThemesRowSchema.safeParse(this.get("own-color-themes"));
    const size = joinSize(appearance.size, this.get("smaller-size"));
    return foldAmbientPause({
      ...DEFAULT_APPEARANCE,
      ...appearance,
      ...(size === undefined ? {} : { size }),
      ...(maximize.success
        ? { keepCardsMaximized: maximize.data.keep, cardsMaximized: maximize.data.maximized }
        : {}),
      ...(language.success ? { language: language.data.language } : {}),
      ...(fonts.success && Object.keys(fonts.data.fonts).length > 0
        ? { fonts: fonts.data.fonts }
        : {}),
      ...(ambient.data?.on && this.get("ambient-paused") === true ? { ambientPaused: true } : {}),
      ...(this.get("ambient-away-plays") === true ? { ambientPlaysWhenAway: true } : {}),
      ...(this.get("crew-grouping") === "project" ? { crewGrouping: "project" as const } : {}),
      ...(this.get("card-view") === "list" ? { cardView: "list" as const } : {}),
      ...(this.get("side-by-side-views") === false ? { sideBySideViews: false } : {}),
      ...(ambient.success
        ? { ambientMusic: ambient.data.on, ambientVolume: ambient.data.volume }
        : {}),
      ...(style.success ? { ambientStyle: style.data.style } : {}),
      ...(wrapped.success ? { usageWrapped: wrapped.data.choices } : {}),
      ...(opened.success ? { usageWrappedOpened: opened.data.on } : {}),
      ...(own.success && own.data.styles.length > 0 ? { ambientOwnStyles: own.data.styles } : {}),
      ...(ownThemes.success && ownThemes.data.themes.length > 0
        ? { ownColorThemes: ownThemes.data.themes }
        : {}),
      // An older build that switched Dark or Light left the theme on the other base: the base wins.
      ...(color.success && color.data.base === appearance.theme
        ? { colorTheme: color.data.theme }
        : {}),
    });
  }

  /**
   * Saves the look. Keep cards maximized and whether cards are maximized go
   * to their own row (`card-maximize`), so the `appearance` row stays one an
   * older build parses (docs/saved-data-compatibility.md); a look without
   * them keeps the saved ones. The language goes to its own row too
   * (`language`), and a look without it follows the computer again: the
   * window always writes the whole look, so a missing language is the
   * captain's choice to follow the computer. The fonts go to their own row
   * (`fonts`) the same way, and a look without them takes Infinitary's own.
   * The ambient music's switch and volume go to their own row
   * (`ambient-music`), and a look without them keeps the saved ones; its
   * style goes to `ambient-style` the same way. Keep playing while away is
   * `ambient-away-plays`, kept only while on, and grouping the crew by
   * project is `crew-grouping`, kept only while chosen, as the list view is
   * `card-view`, and side-by-side views are `side-by-side-views`, kept only
   * while off. A look saved paused, by this
   * build's read of the old `ambient-paused` row or by an older view, is
   * saved off and the row removed (`foldAmbientPause`). The person's own
   * styles and color themes are never saved here: they are the one list every
   * window shows, and `setOwnList` alone writes it, so a look carrying an older
   * copy of it changes nothing. The color theme goes to `color-theme` with
   * its base, and a look without one removes the row, as the language does:
   * picking Dark or Light is a look with no color theme. The
   * Wrapped view's options go to `usage-wrapped` and the day it last opened
   * to `usage-wrapped-opened`, and a look without them, such as an older
   * view's, keeps the saved ones. A size below 100 goes to `smaller-size`
   * and the `appearance` row keeps 100, which an older build reads; any
   * other size removes that row.
   */
  setAppearance(appearance: Appearance): void {
    const {
      language: _saved,
      fonts: _savedFonts,
      colorTheme: _savedColorTheme,
      ...was
    } = this.getAppearance();
    const {
      keepCardsMaximized,
      cardsMaximized,
      language,
      fonts,
      ambientMusic,
      ambientPaused: _paused,
      ambientPlaysWhenAway,
      ambientVolume,
      ambientStyle,
      ambientOwnStyles: _ownStyles,
      colorTheme,
      ownColorThemes: _ownThemes,
      crewGrouping,
      cardView,
      sideBySideViews,
      usageWrapped,
      usageWrappedOpened,
      size: chosenSize,
      ...rest
    } = foldAmbientPause({
      ...was,
      ...appearance,
    });
    const size = splitSize(chosenSize);
    const look = { ...rest, ...(size.look === undefined ? {} : { size: size.look }) };
    if (ambientMusic !== undefined || ambientVolume !== undefined)
      this.set("ambient-music", {
        on: ambientMusic ?? false,
        volume: ambientVolume ?? DEFAULT_AMBIENT_VOLUME,
      });
    if (ambientStyle !== undefined) this.set("ambient-style", { style: ambientStyle });
    if (usageWrapped !== undefined) this.set("usage-wrapped", { choices: usageWrapped });
    if (usageWrappedOpened !== undefined)
      this.set("usage-wrapped-opened", { on: usageWrappedOpened });
    this.remove("ambient-paused");
    if (ambientPlaysWhenAway) this.set("ambient-away-plays", true);
    else this.remove("ambient-away-plays");
    if (crewGrouping === "project") this.set("crew-grouping", "project");
    else this.remove("crew-grouping");
    if (cardView === "list") this.set("card-view", "list");
    else this.remove("card-view");
    if (sideBySideViews === false) this.set("side-by-side-views", false);
    else this.remove("side-by-side-views");
    if (colorTheme === undefined) this.remove("color-theme");
    else this.set("color-theme", { theme: colorTheme, base: look.theme });
    if (language === undefined) this.remove("language");
    else this.set("language", { language });
    if (fonts === undefined || Object.keys(fonts).length === 0) this.remove("fonts");
    else this.set("fonts", { fonts });
    if (size.below === undefined) this.remove("smaller-size");
    else this.set("smaller-size", size.below);
    this.set("appearance", look);
    this.set("wash-opacity-v2", true);
    if (keepCardsMaximized !== undefined || cardsMaximized !== undefined)
      this.set("card-maximize", {
        keep: keepCardsMaximized ?? false,
        maximized: cardsMaximized ?? false,
      });
  }

  /**
   * The person's own styles and color themes, the one list every window shows
   * (docs/themes.md, "Your own themes"), from the rows an older build keeps in
   * its look, so a build from before the list still reads them as its own. A
   * row that cannot be read is none.
   */
  getOwnList(): OwnList {
    const styles = ambientOwnRowSchema.safeParse(this.get("ambient-own-styles"));
    const themes = ownColorThemesRowSchema.safeParse(this.get("own-color-themes"));
    return {
      styles: styles.success ? styles.data.styles : [],
      themes: themes.success ? themes.data.themes : [],
    };
  }

  /** Saves either half given; an empty half removes its row. */
  setOwnList(change: OwnListChange): OwnList {
    if (change.styles !== undefined) {
      if (change.styles.length === 0) this.remove("ambient-own-styles");
      else this.set("ambient-own-styles", { styles: change.styles });
    }
    if (change.themes !== undefined) {
      if (change.themes.length === 0) this.remove("own-color-themes");
      else this.set("own-color-themes", { themes: change.themes });
    }
    return this.getOwnList();
  }

  /**
   * The rails' layout: the `layout` row, with the arrangement and the last
   * More pick from a row of their own (`panel-arrangement`), so an older
   * build, which reads `layout` strictly, still parses it and keeps the
   * collapse choices (docs/saved-data-compatibility.md).
   */
  getLayout(): Layout {
    const parsed = layoutSchema.safeParse(this.get("layout"));
    const {
      arrangement: _row,
      morePick: _pick,
      panelProjects: _projects,
      ...layout
    } = parsed.success ? parsed.data : DEFAULT_LAYOUT;
    const projects = panelProjectsRowSchema.safeParse(this.get("panel-projects"));
    const withProjects: Layout = projects.success
      ? { ...layout, panelProjects: projects.data.panels }
      : layout;
    const arranged = panelArrangementRowSchema.safeParse(this.get("panel-arrangement"));
    if (!arranged.success) return withProjects;
    return {
      ...withProjects,
      arrangement: arranged.data.arrangement,
      ...(arranged.data.morePick ? { morePick: arranged.data.morePick } : {}),
    };
  }

  /**
   * Saves the layout. One without an arrangement keeps the saved
   * arrangement and More pick; one with an arrangement saves both as given.
   * Each panel's projects follow the same rule: a layout without them keeps
   * the saved ones, and an empty record removes the row.
   */
  setLayout(layout: Layout): void {
    const { arrangement, morePick, panelProjects, ...rest } = layout;
    this.set("layout", rest);
    if (arrangement)
      this.set("panel-arrangement", { arrangement, ...(morePick ? { morePick } : {}) });
    if (panelProjects === undefined) return;
    if (Object.keys(panelProjects).length === 0) this.remove("panel-projects");
    else this.set("panel-projects", { panels: panelProjects });
  }

  /**
   * The host-owned switch over the captain's own panels (Step 5). Absent
   * (every install before Step 5) means on, which is what the app did.
   */
  getPersonalPanels(): PersonalPanels {
    const parsed = personalPanelsSchema.safeParse(this.get("panels"));
    return parsed.success ? parsed.data : DEFAULT_PERSONAL_PANELS;
  }

  setPersonalPanels(panels: PersonalPanels): void {
    this.set("panels", panels);
  }

  /**
   * The keys a person changed on this Mac (docs/keyboard.md, "Changing
   * keys"). Absent is nothing changed; a row that cannot be read is the
   * catalog's keys, said so, and stays as it was until the next change.
   */
  getKeymap(): SavedKeymapRead {
    return readSavedKeymap(this.has("keyboard") ? (this.get("keyboard") ?? null) : undefined);
  }

  setKeymap(keymap: SavedKeymap): void {
    this.set("keyboard", keymap);
  }

  /**
   * A missing row is a fresh install (Diagnostics on). A row that is
   * there but unreadable could have been someone's "off", so it reads as
   * off rather than as the default.
   */
  getSharing(): Sharing {
    const raw = this.get("sharing");
    if (raw === undefined && !this.has("sharing")) return DEFAULT_SHARING;
    const parsed = sharingSchema.safeParse(raw);
    if (parsed.success) return parsed.data;
    return { ...DEFAULT_SHARING, diagnostics: { ...DEFAULT_SHARING.diagnostics, enabled: false } };
  }

  setSharing(sharing: Sharing): void {
    this.set("sharing", sharing);
  }

  /** The dev-only local seat's row (roadmap 1.7); a packaged build never reads it. */
  getLocalOrchestrator(): LocalOrchestratorSetting {
    const parsed = localOrchestratorSettingSchema.safeParse(this.get("local-orchestrator"));
    return parsed.success ? parsed.data : DEFAULT_LOCAL_ORCHESTRATOR_SETTING;
  }

  setLocalOrchestrator(setting: LocalOrchestratorSetting): void {
    this.set("local-orchestrator", setting);
  }

  /**
   * The launch marker safe mode is decided from (Step 5, `personal/
   * safeMode.ts`): a row written at boot and cleared once the app has been
   * up long enough to call the launch good, or on a clean quit. A launch
   * that finds the previous one still pending is counting a crash.
   */
  getLaunchRecord(): LaunchRecord {
    const parsed = launchRecordSchema.safeParse(this.get("launch"));
    return parsed.success ? parsed.data : { pending: false, earlyCrashes: 0 };
  }

  setLaunchRecord(record: LaunchRecord): void {
    this.set("launch", record);
  }

  /**
   * Which app version this profile last ran (docs/release-notes.md "Version
   * tracking"). A missing or unreadable row has no known baseline; nothing is
   * inferred from it.
   */
  getReleaseTracking(): ReleaseTrackingRecord {
    const parsed = releaseTrackingSchema.safeParse(this.get("release-tracking"));
    return parsed.success ? parsed.data : UNKNOWN_RELEASE_TRACKING;
  }

  setReleaseTracking(record: ReleaseTrackingRecord): void {
    this.set("release-tracking", releaseTrackingSchema.parse(record));
  }

  /**
   * The first-launch record (docs/first-launch.md): when the host welcomed
   * the captain and when their first turn was accepted, plus durable welcome
   * eligibility/identity. New welcomedAt means committed creation; legacy
   * values mean wake scheduling. The gate remains derived from serving facts.
   */
  getFirstRun(): FirstRunRecord {
    const parsed = firstRunRecordSchema.safeParse(this.get("first-run"));
    return parsed.success ? parsed.data : EMPTY_FIRST_RUN;
  }

  setFirstRun(record: FirstRunRecord): void {
    this.set("first-run", record);
  }

  getDictation(): DictationSettings {
    const parsed = dictationSettingsSchema.safeParse(this.get("dictation"));
    return parsed.success ? parsed.data : { ...DEFAULT_DICTATION, key: this.dictationKey };
  }

  setDictation(setting: DictationSettings): void {
    this.set("dictation", setting);
  }

  getRunbookStates(): Record<string, boolean> {
    const parsed = runbookStateSchema.safeParse(this.get("runbooks"));
    if (!parsed.success) return {};
    // Batched pull requests was saved as `queue` before its id became `batches`: the choice carries.
    const { queue, ...states } = parsed.data;
    return queue === undefined || states.batches !== undefined
      ? states
      : { ...states, batches: queue };
  }

  setRunbookStates(states: Record<string, boolean>): void {
    this.set("runbooks", runbookStateSchema.parse(states));
  }

  /** Global instructions and skills for new crewmate sessions, off by default. */
  getPersonalResourcesEnabled(): boolean {
    return this.get("personal-resources") === true;
  }

  setPersonalResourcesEnabled(enabled: boolean): void {
    this.set("personal-resources", enabled);
  }

  /**
   * The person's Crew actions pick (Settings → General; docs/managed-policy.md,
   * "Approval modes"), Full access until they pick another. A value this
   * build does not offer reads as Full access; the administrator's policy
   * decides whether the crew runs in it.
   */
  getCrewApprovalMode(): ApprovalMode {
    const parsed = approvalModeSchema.safeParse(this.get("crew-approval-mode"));
    return parsed.success ? parsed.data : DEFAULT_APPROVAL_MODE;
  }

  setCrewApprovalMode(mode: ApprovalMode): void {
    this.set("crew-approval-mode", approvalModeSchema.parse(mode));
  }

  /**
   * The person's hooks for crew work (docs/hooks.md): off with none approved
   * until they turn Hooks on. Each entry is read on its own, so one this
   * build cannot read is left out, and never runs.
   */
  getHooks(): SavedHooks {
    const parsed = savedHooksSchema.safeParse(this.get("crew-hooks"));
    if (!parsed.success) return { enabled: false, approved: [], written: [] };
    return {
      enabled: parsed.data.enabled,
      approved: parsed.data.approved.flatMap((entry) => {
        const hook = approvedHookSchema.safeParse(entry);
        return hook.success ? [hook.data] : [];
      }),
      written: parsed.data.written.flatMap((entry) => {
        const hook = writtenHookSchema.safeParse(entry);
        return hook.success ? [hook.data] : [];
      }),
    };
  }

  setHooks(hooks: SavedHooks): void {
    this.set("crew-hooks", hooks);
  }

  /**
   * Where long conversations summarize (Settings → Intelligence; INF-6693),
   * Automatic until the person picks another point. A value this build does
   * not offer reads as Automatic.
   */
  getSummaryPoint(): SummaryPoint {
    const parsed = summaryPointSchema.safeParse(this.get("summary-point"));
    return parsed.success ? parsed.data : DEFAULT_SUMMARY_POINT;
  }

  setSummaryPoint(point: SummaryPoint): void {
    this.set("summary-point", summaryPointSchema.parse(point));
  }

  /**
   * The Image generation list's switches (Settings → Intelligence;
   * docs/image-generation.md), the one writer of the choice under the key
   * `image-generation`: a row never switched is absent, which reads as on.
   * A saved value this build cannot read reads as none switched.
   */
  getImageGeneration(): ImageGenerationChoice {
    const parsed = savedImageGenerationSchema.safeParse(this.get("image-generation"));
    const saved = parsed.success ? parsed.data : {};
    return {
      ...(saved.codex !== undefined ? { codex: saved.codex } : {}),
      ...(saved.grok !== undefined ? { grok: saved.grok } : {}),
    };
  }

  setImageGenerationRow(row: ImageGenerationRow, allowed: boolean): ImageGenerationChoice {
    const parsed = savedImageGenerationSchema.safeParse(this.get("image-generation"));
    this.set("image-generation", { ...(parsed.success ? parsed.data : {}), [row]: allowed });
    return this.getImageGeneration();
  }

  /**
   * The Web search list's switches (Settings → Intelligence; docs/web-search.md),
   * the one writer of the choice: a row never switched is absent, which reads
   * as allowed. A saved value this build cannot read reads as none switched.
   */
  getWebSearch(): WebSearchChoice {
    const { codex, claude, exa } = this.savedWebSearch();
    const switches: WebSearchChoice = {
      ...(codex === undefined ? {} : { codex }),
      ...(claude === undefined ? {} : { claude }),
      ...(exa === undefined ? {} : { exa }),
    };
    const known = this.knownServices();
    for (const each of known) if (each.allowed === false) switches[each.service] = false;
    return known.length ? { ...switches, added: known.map((each) => each.service) } : switches;
  }

  /** A service's switch is kept beside its key, and only while it is added. */
  setWebSearchRow(row: WebSearchRow, allowed: boolean): WebSearchChoice {
    if (isSearchService(row)) {
      const saved = this.savedServices();
      if (saved?.some((each) => readService(each)?.service === row))
        this.setServices(
          saved.map((each) => {
            const read = readService(each);
            if (read?.service !== row) return each;
            const { allowed: _was, ...rest } = read;
            return allowed ? rest : { ...rest, allowed: false as const };
          }),
        );
    } else {
      this.set(
        "web-search",
        savedWebSearchSchema.parse({ ...this.savedWebSearch(), [row]: allowed }),
      );
    }
    return this.getWebSearch();
  }

  /**
   * The services this build can search with, in the order added, each with
   * the reference of its key's hidden entry in Secrets (never the key) and
   * whether the service last refused that key.
   */
  getWebSearchKeys(): SavedSearchService[] {
    return this.knownServices().map(({ service, ref, refused }) => ({
      service,
      ref,
      ...(refused ? { refused } : {}),
    }));
  }

  /**
   * Adds a service after the others with its key's Secrets reference,
   * starting allowed; a service added again keeps its place and takes the
   * new reference. Answers the reference it replaced, for its caller to forget.
   */
  addWebSearchService(service: SearchService, ref: string): string | undefined {
    const saved = this.savedServices() ?? [];
    const replaced = this.knownServices().find((each) => each.service === service)?.ref;
    this.setServices(
      replaced
        ? saved.map((each) => (readService(each)?.ref === replaced ? { service, ref } : each))
        : [...saved, { service, ref }],
    );
    return replaced === ref ? undefined : replaced;
  }

  /** Removes a service and its switch; answers its key's reference, for its caller to forget. */
  removeWebSearchService(service: SearchService): string | undefined {
    const saved = this.savedServices() ?? [];
    const removed = this.knownServices().find((each) => each.service === service);
    if (!removed) return undefined;
    this.setServices(saved.filter((each) => readService(each)?.service !== service));
    return removed.ref;
  }

  /** Records whether a service refused the key under `ref`; a key replaced since is left alone. */
  markWebSearchKey(service: SearchService, ref: string, refused: boolean): void {
    const saved = this.savedServices() ?? [];
    const at = this.knownServices().find((each) => each.service === service && each.ref === ref);
    if (!at || (at.refused === true) === refused) return;
    this.setServices(
      saved.map((each) => {
        const read = readService(each);
        if (read?.service !== service || read.ref !== ref) return each;
        const { refused: _was, ...rest } = read;
        return refused ? { ...rest, refused: true as const } : rest;
      }),
    );
  }

  /**
   * Every saved service's key reference, a newer build's services included,
   * or undefined when the saved value or any entry in it cannot be read, so
   * Secrets forgets no key it may name.
   */
  readWebSearchKeys(): { service: string; ref: string }[] | undefined {
    const read = this.savedServices()?.map(readService);
    return read?.every((each) => each !== undefined) ? read : undefined;
  }

  /** The plan rows' and Exa Free's switches; a value this build cannot read reads as none switched. */
  private savedWebSearch(): SavedWebSearch {
    const parsed = savedWebSearchSchema.safeParse(this.get("web-search"));
    return parsed.success ? parsed.data : {};
  }

  /** The saved entries as written, or undefined when the list cannot be read. */
  private savedServices(): unknown[] | undefined {
    if (!this.has("web-search-services")) return [];
    const parsed = savedServicesSchema.safeParse(this.get("web-search-services"));
    return parsed.success ? parsed.data.services : undefined;
  }

  /** The saved services this build can search with, each once, in the order added. */
  private knownServices(): (SavedService & { service: SearchService })[] {
    const seen = new Set<string>();
    return (this.savedServices() ?? [])
      .map(readService)
      .filter(
        (each): each is SavedService & { service: SearchService } =>
          each !== undefined &&
          searchServiceSchema.safeParse(each.service).success &&
          !seen.has(each.service) &&
          Boolean(seen.add(each.service)),
      );
  }

  /**
   * Writes the services, keeping the row's other fields as read. A value it
   * cannot read is never written over, since it may name keys in Secrets.
   */
  private setServices(services: unknown[]): void {
    const parsed = savedServicesSchema.safeParse(this.get("web-search-services"));
    if (this.has("web-search-services") && !parsed.success)
      throw new Error("The saved web search services cannot be read.");
    this.set(
      "web-search-services",
      savedServicesSchema.parse({ ...(parsed.success ? parsed.data : {}), services }),
    );
  }

  /**
   * How long a closed task's working files stay after its close (Settings →
   * General; docs/task-retention.md, "Keeping working files longer"): a
   * week until the person picks a longer time. A value this build does not
   * offer reads as a week, the rule it had before.
   */
  getKeptFilesLength(): KeptFilesLength {
    const parsed = keptFilesLengthSchema.safeParse(this.get("kept-files-length"));
    return parsed.success ? parsed.data : DEFAULT_KEPT_FILES_LENGTH;
  }

  setKeptFilesLength(length: KeptFilesLength): void {
    this.set("kept-files-length", keptFilesLengthSchema.parse(length));
  }

  /**
   * When the person last removed every kept working file, by Remove or a
   * purge, on this computer's clock: a computer that runs work deletes what
   * it kept before then (`kept-files-there.md`); undefined before the first.
   */
  getKeptFilesRemovedAt(): number | undefined {
    const parsed = z.number().safeParse(this.get("kept-files-removed-at"));
    return parsed.success ? parsed.data : undefined;
  }

  setKeptFilesRemovedAt(at: number): void {
    this.set("kept-files-removed-at", at);
  }

  /**
   * Each computer's last answer about the working files it keeps, by device
   * id, so the row and a shorter choice's count still name them after a
   * restart before that computer answers again (`kept-files-there.md`).
   */
  getKeptFilesThere(): Record<string, KeptFilesThere[]> {
    const parsed = z
      .record(z.string(), z.array(keptFilesThereSchema))
      .safeParse(this.get("kept-files-there"));
    return parsed.success ? parsed.data : {};
  }

  setKeptFilesThere(held: Record<string, readonly KeptFilesThere[]>): void {
    this.set("kept-files-there", held);
  }

  /**
   * The home's personal set as it last read it: its fingerprint and since
   * when it has had it (docs/personal-resources.md, "One set, kept on each
   * computer"); undefined before the first read.
   */
  getPersonalVersion(): { version: string; since: number } | undefined {
    const parsed = personalSeenSchema.safeParse(this.get("personal-version"));
    return parsed.success ? parsed.data : undefined;
  }

  setPersonalVersion(seen: { version: string; since: number }): void {
    this.set("personal-version", personalSeenSchema.parse(seen));
  }

  /**
   * The app's own cost limit (docs/usage.md, "The cost limit"): the limit a
   * task follows when neither it nor its project sets one, $50 until the
   * captain changes it.
   */
  getTaskCostLimit(): CostLimit {
    const parsed = costLimitSchema.safeParse(this.get("task-cost-limit"));
    return parsed.success ? parsed.data : DEFAULT_COST_LIMIT;
  }

  setTaskCostLimit(limit: CostLimit): void {
    this.set("task-cost-limit", costLimitSchema.parse(limit));
  }

  /**
   * The check of existing tasks under way (docs/task-tags.md, "Checking
   * existing tasks"), kept so a restart resumes it; null once it ends or
   * stops. `at` is when it started, which fixes the tasks it reads.
   */
  getTagCheck(): SavedTagCheck | null {
    const parsed = savedTagCheckSchema.safeParse(this.get("tag-check"));
    return parsed.success ? parsed.data : null;
  }

  setTagCheck(check: SavedTagCheck | null): void {
    if (check) this.set("tag-check", savedTagCheckSchema.parse(check));
    else this.remove("tag-check");
  }

  /**
   * Where automatic tagging's reads of new tasks start: set when it begins
   * asking, so turning it on, or a first start of a build that has it,
   * leaves the tasks filed before to a check; then moved up to the newest
   * task each time nothing is owed. Absent until it first begins.
   */
  getTagAutoSince(): number | null {
    const parsed = z.number().finite().safeParse(this.get("tag-auto-since"));
    return parsed.success ? parsed.data : null;
  }

  setTagAutoSince(at: number): void {
    this.set("tag-auto-since", at);
  }

  /** Notifications when the window is not front (P2): default on. */
  getNotificationsEnabled(): boolean {
    return this.get("notifications") !== false;
  }

  setNotificationsEnabled(enabled: boolean): void {
    this.set("notifications", enabled);
  }

  /**
   * The folder the person chose for new projects (Settings -> Projects);
   * null = the app's own fleet root. `RepoRegistry` validates every write.
   */
  getProjectsFolder(): string | null {
    const parsed = projectsFolderSchema.safeParse(this.get("projects-folder"));
    return parsed.success ? parsed.data.path : null;
  }

  setProjectsFolder(path: string | null): void {
    this.set("projects-folder", path === null ? null : { path });
  }

  /**
   * The connection file this computer reads custom connections from
   * (Settings → Intelligence); null = none. `CustomApiFileSource` checks each write.
   */
  getCustomApiFile(): string | null {
    const parsed = projectsFolderSchema.safeParse(this.get("custom-api-file"));
    return parsed.success ? parsed.data.path : null;
  }

  setCustomApiFile(path: string | null): void {
    this.set("custom-api-file", path === null ? null : { path });
  }

  /** Presence default (D-17): dock on. Start-at-login lives with the OS. */
  getShowInDock(): boolean {
    const parsed = dockSchema.safeParse(this.get("dock"));
    return parsed.success ? parsed.data.showInDock : true;
  }

  setShowInDock(showInDock: boolean): void {
    this.set("dock", { showInDock });
  }

  getFlag(key: string): boolean {
    return this.get(`flag:${key}`) === true;
  }

  setFlag(key: string, value: boolean): void {
    this.set(`flag:${key}`, value);
  }

  /**
   * The fixed model the Firstmate agent runs on (captain decision Q2).
   * Null means not chosen yet; the agent derives a subscription-based
   * default once and persists it here so behavior never silently changes.
   */
  getFirstmateModel(): PiModelRefView | null {
    return this.projected("firstmate-model", () => {
      const parsed = piModelRefViewSchema.safeParse(this.get("firstmate-model"));
      return parsed.success ? parsed.data : null;
    });
  }

  setFirstmateModel(model: PiModelRefView | null): void {
    this.set("firstmate-model", model);
  }

  /** Persist the model and its provider-compatible account as one attachment choice. */
  setFirstmateBinding(model: PiModelRefView | null, accountId: string | null): void {
    this.db.transaction(() => {
      this.setFirstmateModel(model);
      this.setFirstmateAccount(accountId);
    })();
  }

  /**
   * The flagship account the Firstmate agent is bound to (broker phase 6):
   * a broker-derived default chosen once and persisted, exactly parallel to
   * the fixed Firstmate model - user-visible, never silently changed except
   * by the sibling-rebind ladder, which announces itself.
   */
  getFirstmateAccount(): string | null {
    const value = this.get("firstmate-account");
    return typeof value === "string" && value.length > 0 ? value : null;
  }

  setFirstmateAccount(accountId: string | null): void {
    this.set("firstmate-account", accountId);
  }

  /** The Firstmate agent's rolling session file (captain decision Q4). */
  getFirstmateSessionFile(): string | null {
    const value = this.get("firstmate-session-file");
    return typeof value === "string" && value.length > 0 ? value : null;
  }

  setFirstmateSessionFile(path: string | null): void {
    this.set("firstmate-session-file", path);
  }

  /**
   * The Firstmate's rolling session on the Claude seat, by the client's
   * session id: the Claude backend's resume pointer beside the Pi file's.
   */
  getFirstmateClaudeSession(): string | null {
    const value = this.get("firstmate-claude-session");
    return typeof value === "string" && value.length > 0 ? value : null;
  }

  setFirstmateClaudeSession(sessionId: string | null): void {
    this.set("firstmate-claude-session", sessionId);
  }

  /**
   * The Firstmate's rolling session on the Antigravity seat, by the
   * program's conversation id, kept in the seat's own folder.
   */
  getFirstmateAntigravitySession(): string | null {
    const value = this.get("firstmate-antigravity-session");
    return typeof value === "string" && value.length > 0 ? value : null;
  }

  setFirstmateAntigravitySession(sessionId: string | null): void {
    this.set("firstmate-antigravity-session", sessionId);
  }

  /**
   * Where the Firstmate's seat was when the captain moved it off a paused
   * account (W1 S9): the provider and account it left and why, and whether
   * the "move back" card has been offered since that account served again.
   * Null once the seat is back, or the captain chose another model.
   */
  getFirstmateMovedFrom(): FirstmateMovedFrom | null {
    const parsed = firstmateMovedFromSchema.safeParse(this.get("firstmate-moved-from"));
    return parsed.success ? parsed.data : null;
  }

  setFirstmateMovedFrom(movedFrom: FirstmateMovedFrom | null): void {
    this.set("firstmate-moved-from", movedFrom);
  }

  /**
   * The pause the Firstmate's seat is in (W1 S9): the account, its class,
   * and where its card offered to move. Durable, so a restart neither
   * repeats the pause's feed line and ledger row nor leaves its card up
   * once the account serves again. Null while the seat serves.
   */
  getFirstmatePaused(): FirstmatePaused | null {
    const parsed = firstmatePausedSchema.safeParse(this.get("firstmate-paused"));
    return parsed.success ? parsed.data : null;
  }

  setFirstmatePaused(paused: FirstmatePaused | null): void {
    this.set("firstmate-paused", paused);
  }

  /**
   * The bounded record of the Firstmate's recent turns a seat move carries
   * across (`seatDigest.ts`), oldest first. An unreadable record is empty.
   */
  getFirstmateSeatDigest(): SeatDigestEntry[] {
    const parsed = z.array(seatDigestEntrySchema).safeParse(this.get("firstmate-seat-digest"));
    return parsed.success ? parsed.data : [];
  }

  setFirstmateSeatDigest(entries: readonly SeatDigestEntry[]): void {
    this.set("firstmate-seat-digest", entries);
  }

  /** The supervision session's rolling session file (design B). */
  getSupervisionSessionFile(): string | null {
    const value = this.get("supervision-session-file");
    return typeof value === "string" && value.length > 0 ? value : null;
  }

  setSupervisionSessionFile(path: string | null): void {
    this.set("supervision-session-file", path);
  }

  /**
   * Declined app-raised offers kept at the home (INF-9313 part 2): offer kind,
   * subject, choices offered and when the no came. An unreadable record is empty.
   */
  getOfferDeclines(): OfferDecline[] {
    const parsed = offerDeclinesSchema.safeParse(this.get("app-offer-declines"));
    return parsed.success ? parsed.data : [];
  }

  setOfferDeclines(entries: readonly OfferDecline[]): void {
    this.set("app-offer-declines", entries);
  }
}
