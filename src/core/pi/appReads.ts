import { findOwnStyle, noOwnStyle } from "@shared/ambientOwn";
import { automationSpecSchema } from "@shared/automation";
import { deviceNamed } from "@shared/devices";
import type { CoreInvokeChannel, InvokeRequest } from "@shared/ipc";
import {
  type AnyCommandId,
  type Bindings,
  bindingLabel,
  COMMAND_IDS,
  KEYBOARD_COMMANDS,
  keysOf,
} from "@shared/keyboard";
import {
  isChanged,
  type KeymapSnapshot,
  resolveBindings,
  type SavedKeymap,
  type SavedKeymapRead,
} from "@shared/keymap";
import { offModelsOf } from "@shared/modelSlots";
import { findOwnTheme, noOwnTheme } from "@shared/ownColorThemes";
import type { KeySystem } from "@shared/platform";
import { type ReadName, readCatalog } from "@shared/reads";
import { DEFAULT_USAGE_QUERY, USAGE_TASK_PAGE } from "@shared/usage";
import { DEFAULT_USAGE_WRAPPED_QUERY } from "@shared/usageWrapped";
import { z } from "zod";
import type { CoreDispatch } from "../dispatcher";
import { AUTOMATION_RULE_READ } from "../orchestrator/rulePointer";
import { FIRSTMATE_GUIDES, type FirstmateGuideName, GUIDE_READ } from "../prompts/firstmateGuides";
import type { Runbooks } from "../runbooks/runbooks";

/**
 * The first mate's named reads (INF-5326's piece 3): what Settings shows that
 * the action list's current values leave out, read on demand through
 * `app_state`'s `read`, never added to the context a turn builds.
 *
 * A read the window's read catalog already names (`readCatalog`,
 * src/shared/reads.ts) is run through that entry's own args and request, so
 * the first mate and a panel read the same thing the same way. The rest read
 * a core channel Settings already asks, and are the first mate's alone: a
 * catalog entry would also open them to panels, which is a separate choice.
 */
type AppRead = {
  /** What it answers, as `area: "reads"` lists it. */
  about: string;
  args: z.ZodType;
  defaults?: Record<string, unknown>;
  run: (dispatch: CoreDispatch, args: unknown, host: ReadHost) => Promise<unknown>;
};

/** What a read knows of the home beyond its requests. */
export type ReadHost = {
  /** The home's system (`host.app.platform`); a Mac's unless named. */
  platform?: string;
  /** The window's installed keys (`HostCapabilities.installedKeys`); null or absent with no window open. */
  installedKeys?: () => KeymapSnapshot | null;
  /** The runbooks, which `runbooks.crew` and a runbook's `firstmate.guide` read; absent with none connected. */
  runbooks?: Pick<Runbooks, "crewPart" | "firstmateGuide">;
};

/**
 * Resolves a computer name or id to the controlling computer whose window
 * the first mate asks (docs/view.md, "What the first mate asks of a window").
 */
export async function windowComputer(
  dispatch: CoreDispatch,
  computer: string,
): Promise<{ deviceId: string; name: string }> {
  const macs = (await dispatch("inf:devices:list", [])).filter(
    (device) => device.kind === "mac" || device.kind === "view",
  );
  const wanted = computer.trim().toLowerCase();
  const byId = macs.find((device) => device.id === computer);
  const byName = macs.filter((device) => deviceNamed(device, wanted));
  if (!byId && byName.length > 1)
    throw new Error(`More than one Mac is named ${computer}; name it by its id.`);
  const found = byId ?? byName[0];
  if (!found)
    throw new Error(
      `No Mac that controls this one is named ${computer}. Leave computer out for this computer${macs.length ? `, or name one of ${macs.map((device) => device.name).join(", ")}` : ""}.`,
    );
  return { deviceId: found.id, name: found.name };
}

function fromCatalog(name: ReadName, defaults?: Record<string, unknown>): AppRead {
  const entry = readCatalog[name];
  return {
    about: entry.description,
    args: entry.args,
    ...(defaults ? { defaults } : {}),
    run: (dispatch, args) =>
      dispatch(
        entry.channel,
        (entry.toRequest as (a: unknown, grant: object) => unknown[])(args, {}),
      ),
  };
}

function overChannel<C extends CoreInvokeChannel>(
  about: string,
  channel: C,
  args: z.ZodType,
  toRequest: (args: never) => InvokeRequest<C>,
): AppRead {
  return {
    about,
    args,
    run: (dispatch, value) => dispatch(channel, toRequest(value as never)),
  };
}

const deviceArgs = z.strictObject({ id: z.string().min(1).max(64) });
const ownStyleArgs = z.strictObject({ name: z.string().min(1).max(40) });
const runbookArgs = z.strictObject({ runbook: z.string().min(1).max(80) });
const guideArgs = z.strictObject({ name: z.string().min(1).max(80) });
const ruleArgs = z.strictObject({ id: z.string().min(1).max(200) });
const offeredArgs = z.strictObject({ text: z.string().min(1).max(80).optional() });
/** A provider can offer hundreds of models by name; past this the answer asks for words. */
const OFFERED_ROWS = 100;

/**
 * The offered models in no level, listed and by-name alike, as Settings'
 * slot board reads them. The text narrows to rows holding every one of its
 * words; which row a person meant stays the first mate's judgment.
 */
async function offeredModels(dispatch: CoreDispatch, args: unknown): Promise<unknown> {
  const { text } = offeredArgs.parse(args);
  const words = (text ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const rows = offModelsOf(await dispatch("inf:models:slots", [])).filter((row) => {
    const haystack = `${row.provider}/${row.id} ${row.label} ${row.providerLabel}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
  return {
    total: rows.length,
    models: rows.slice(0, OFFERED_ROWS).map((row) => ({
      key: `${row.provider}/${row.id}`,
      name: row.label,
      provider: row.providerLabel,
      ...(row.place ? { computer: row.place } : {}),
    })),
    ...(rows.length > OFFERED_ROWS
      ? // i18n-exempt: served to the first mate, a model, never shown
        { more: `${rows.length - OFFERED_ROWS} more; narrow them with text` }
      : {}),
  };
}

/**
 * The keys each command has now, as Keyboard settings lists them. With a
 * window it is the map the window installed, the panels' commands and the
 * keys they displaced included (`source: "installed"`); with none it is the
 * captain's saved keys resolved for the app's own commands alone
 * (`source: "saved"`), which a panel's key may since have displaced.
 */
async function keyboardKeys(dispatch: CoreDispatch, host: ReadHost): Promise<unknown> {
  const system: KeySystem = (host.platform ?? "darwin") === "darwin" ? "mac" : "ctrl";
  const installed = host.installedKeys?.();
  let saved: SavedKeymap;
  let unreadable: boolean;
  let bindings: Bindings;
  if (installed) ({ saved, unreadable, bindings } = installed);
  else {
    const read: SavedKeymapRead = await dispatch("inf:settings:keys:get", []);
    ({ saved, unreadable } = read);
    bindings = resolveBindings(saved, [], system);
  }
  const command = (id: AnyCommandId, label: string, panel?: string) => ({
    id,
    label,
    ...(panel ? { panel } : {}),
    keys: keysOf(bindings, id).map((binding) => bindingLabel(binding, system)),
    changed: isChanged(saved, id),
  });
  return {
    source: installed ? "installed" : "saved",
    preset: saved.preset,
    unreadable,
    commands: [
      ...COMMAND_IDS.map((id) => command(id, KEYBOARD_COMMANDS[id].label)),
      ...(installed?.panels ?? []).map((entry) => command(entry.id, entry.label, entry.panel)),
    ],
  };
}

export const APP_READS = {
  "usage.summary": fromCatalog("usage.summary", DEFAULT_USAGE_QUERY),
  "usage.tasks": fromCatalog("usage.tasks", { ...DEFAULT_USAGE_QUERY, limit: USAGE_TASK_PAGE }),
  "usage.taskCosts": fromCatalog("usage.taskCosts", { period: DEFAULT_USAGE_QUERY.period }),
  "usage.wrapped": fromCatalog("usage.wrapped", DEFAULT_USAGE_WRAPPED_QUERY),
  "automation.history": fromCatalog("automation.history"),
  "automation.kept": fromCatalog("automation.kept"),
  [AUTOMATION_RULE_READ]: {
    // i18n-exempt: served to the first mate, a model, never shown
    about:
      "One automation rule whole, by its id: its name, state, schedule, project and whole prompt, which your context cuts short. Read it when a wake points to the rule whose run led to a task and its prompt is not in your context whole.",
    args: ruleArgs,
    run: async (dispatch, args) => {
      const { id } = ruleArgs.parse(args);
      const list = await dispatch("inf:automation:list", []);
      const rule = list.rules.find((entry) => entry.id === id);
      if (rule) return rule;
      // An unreadable list keeps only the rules last read, so a rule missing
      // from it may still be there: say why, never that it is gone.
      if (list.state === "unavailable") throw new Error(list.reason);
      throw new Error(`No automation rule has the id "${id}": it may have been deleted.`);
    },
  },
  "models.offered": {
    // i18n-exempt: served to the first mate, a model, never shown
    about:
      "Every offered model in no level, which still runs when a task names it: key, name, provider, and computer when not this one. text keeps rows holding each of its words.",
    args: offeredArgs,
    run: (dispatch, args) => offeredModels(dispatch, args),
  },
  "update.status": fromCatalog("update.status"),
  "computers.resources": fromCatalog("computers.resources"),
  "automation.preview": overChannel(
    "The next dates a schedule would run, for a spec shaped as automation-edit's.",
    "inf:automation:preview",
    z.strictObject({ spec: automationSpecSchema }),
    (args: { spec: z.infer<typeof automationSpecSchema> }) => [args.spec],
  ),
  "ambient.own-style": {
    // i18n-exempt: served to the first mate, a model, never shown
    about:
      "One of the person's own ambient styles, whole, by its name or id, as the ambient-own-style line's current value names them: read it before saving it changed.",
    args: ownStyleArgs,
    run: async (dispatch, args) => {
      const { name } = ownStyleArgs.parse(args);
      const saved = (await dispatch("inf:settings:own-list:get", [])).styles;
      const style = findOwnStyle(saved, name);
      if (!style) throw new Error(noOwnStyle(name, saved));
      return style;
    },
  },
  "theme.own-theme": {
    // i18n-exempt: served to the first mate, a model, never shown
    about:
      "One of the person's own color themes, whole, by its name or id, as the own-theme line's current value names them: its name and six colors, as asked. Read it before saving it changed.",
    args: ownStyleArgs,
    run: async (dispatch, args) => {
      const { name } = ownStyleArgs.parse(args);
      const saved = (await dispatch("inf:settings:own-list:get", [])).themes;
      const theme = findOwnTheme(saved, name);
      if (!theme) throw new Error(noOwnTheme(name, saved));
      return theme;
    },
  },
  "runbooks.crew": {
    // i18n-exempt: served to the first mate, a model, never shown
    about:
      "A runbook's crew part, by its id or name, on or off: each crew section with the selector that serves it, and its skills' names. Your runbook text is only its first-mate part; read this before saying what a runbook has crewmates do.",
    args: runbookArgs,
    run: async (_dispatch, args, host) => {
      const { runbook } = runbookArgs.parse(args);
      if (!host.runbooks) throw new Error("Runbooks are not connected.");
      return host.runbooks.crewPart(runbook);
    },
  },
  [GUIDE_READ]: {
    // i18n-exempt: served to the first mate, a model, never shown
    about:
      "A guide your instructions name, whole, by its name: one of your own or an on runbook's first-mate guide by its runbook id. Read it when the moment its line names comes.",
    args: guideArgs,
    run: async (_dispatch, args, host) => {
      const { name } = guideArgs.parse(args);
      const own = name.trim().toLowerCase();
      if (Object.hasOwn(FIRSTMATE_GUIDES, own))
        return { guide: own, text: FIRSTMATE_GUIDES[own as FirstmateGuideName] };
      if (!host.runbooks)
        throw new Error(
          `No guide "${name}". Guides: ${Object.keys(FIRSTMATE_GUIDES).join(", ")}; runbooks are not connected.`,
        );
      try {
        const guide = host.runbooks.firstmateGuide(name);
        return { guide: guide.runbook, runbook: guide.name, text: guide.text };
      } catch (error) {
        throw new Error(
          `${error instanceof Error ? error.message : String(error)} Your own guides: ${Object.keys(FIRSTMATE_GUIDES).join(", ")}.`,
        );
      }
    },
  },
  "keyboard.keys": {
    about:
      "Each keyboard command's keys as Keyboard settings shows them and whether the captain changed them; source saved means no window installed them, so a panel's key may differ. Read only: the keys are the captain's to change.",
    args: z.strictObject({}),
    run: (dispatch, _args, host) => keyboardKeys(dispatch, host),
  },
  "devices.copies": overChannel(
    "Where each computer's copy of the record stands, and another first mate answering with this one's number.",
    "inf:standby:list",
    z.strictObject({}),
    () => [],
  ),
  "devices.copy-ready": overChannel(
    "What taking over on a computer that keeps a copy lacks, by its deviceId.",
    "inf:standby:ready",
    deviceArgs,
    (args: { id: string }) => [args.id],
  ),
  "devices.move-ready": overChannel(
    "What moving the first mate to a computer lacks, by its deviceId.",
    "inf:home-move:ready",
    deviceArgs,
    (args: { id: string }) => [args.id],
  ),
} satisfies Record<string, AppRead>;

export type AppReadName = keyof typeof APP_READS;
export const APP_READ_NAMES = Object.keys(APP_READS) as AppReadName[];

/**
 * The reads, as `app_state` answers `area: "reads"`: each one's name, what it
 * answers and its args. They are listed on demand rather than in the tool's
 * own words, which every request carries.
 */
export function appReadList(): string {
  return JSON.stringify(
    APP_READ_NAMES.map((name) => {
      const read: AppRead = APP_READS[name];
      return {
        read: name,
        about: read.about,
        args: read.args.toJSONSchema(),
        ...(read.defaults ? { defaults: read.defaults } : {}),
      };
    }),
  );
}

/** Runs one named read; a name off the list or args it refuses answers words, never a read. */
export async function runAppRead(
  dispatch: CoreDispatch,
  name: string,
  raw: unknown,
  host: ReadHost = {},
): Promise<string> {
  if (!Object.hasOwn(APP_READS, name)) return `No read "${name}". Reads: ${appReadList()}`;
  const read: AppRead = APP_READS[name as AppReadName];
  // Only args left out read as Settings opens them; args that are not one
  // object are refused before any default is merged, never read as none.
  if (raw !== undefined && (raw === null || typeof raw !== "object" || Array.isArray(raw)))
    return `The read ${name} refused its args: they must be one object. Args: ${JSON.stringify(read.args.toJSONSchema())}`;
  const parsed = read.args.safeParse({ ...read.defaults, ...(raw as object | undefined) });
  if (!parsed.success)
    return `The read ${name} refused its args: ${z.prettifyError(parsed.error)} Args: ${JSON.stringify(read.args.toJSONSchema())}`;
  try {
    return JSON.stringify({ read: name, value: await read.run(dispatch, parsed.data, host) });
  } catch (error) {
    return `The read ${name} could not answer: ${error instanceof Error ? error.message : String(error)}`;
  }
}
