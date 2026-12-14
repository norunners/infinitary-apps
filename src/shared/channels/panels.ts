import { z } from "zod";
import { cardFilePieceSchema, cardFileSavedSchema } from "../cardFiles";
import { fileViewAnswerSchema } from "../fileViewer";
import {
  appPanelFilesRequestSchema,
  appPanelFilesSchema,
  appPanelsSchema,
} from "../personal/appPanels";
import { PANEL_KEPT_FILE_ID } from "../personal/keptFiles";
import {
  panelIntegrationsRequestSchema,
  panelIntegrationsResponseSchema,
  personalIdSchema,
  personalInvokeOptionsSchema,
  personalInvokeResultSchema,
  personalSnapshotSchema,
  personalStoreRequestSchema,
  personalStoreResponseSchema,
} from "../personal/manifest";
import { panelMountsSchema } from "../personal/mounts";
import {
  panelFilesRequestSchema,
  panelFilesSchema,
  panelLibraryRequestSchema,
  panelLibrarySchema,
} from "../personal/panelFiles";
import { offPanelSchema, panelRemoveAnswerSchema } from "../personal/panelRemoval";
import { mediatedFetchCallSchema, mediatedFetchResultSchema } from "../plugins/fetch";
import { frameMountAnswerSchema, frameMountRequestSchema } from "../plugins/frameDocument";
import { actionNameSchema } from "../plugins/manifest";
import { sqlAnswerSchema, sqlRequestSchema } from "../sql";
import { type ChannelDeclaration, okSchema } from "./common";

/**
 * Added panels and their data, SQL, and the frames that draw them. A panel
 * shows the same in every window (docs/view.md, "Panels in every window"),
 * so a window on another computer asks what the window on the first mate's
 * own computer asks, and the panel's own code still runs once, there.
 */
export const panelChannels = {
  "inf:plugins:fetch": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([mediatedFetchCallSchema]),
    response: mediatedFetchResultSchema,
  },
  // The record, through SQL (plugin data surface, Phase B; src/shared/sql.ts):
  // one read-only query over the published views the asking plugin was
  // granted. The host adds the grant (`views`); the core's query process
  // runs it under the caps and answers rows or a refusal code.
  "inf:sql:query": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([sqlRequestSchema]),
    response: sqlAnswerSchema,
  },
  // Personal extensions (talk-to-personalize Step 2, docs/ui-plugins.md
  // "Personal extensions"): the snapshot the renderer mounts from, one
  // action call into an extension's `server.ts`, and the extension store's
  // four operations on one channel.
  "inf:plugins:personal:list": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: personalSnapshotSchema,
  },
  // A panel's built files, which the window that draws it reads once and
  // serves to its frame by their hashes (docs/ui-plugins.md, "The frame
  // realm"): answered only for a panel the first mate serves from that
  // source at exactly that version, and a draft only to a window on the
  // first mate's own computer.
  "inf:plugins:files": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([panelFilesRequestSchema]),
    response: panelFilesSchema,
  },
  // The frame realm's library, for a view that does not carry this
  // computer's own build, as a phone never does (docs/view.md, "Panels on
  // the phone"): answered only at this computer's version, so a panel's
  // files and the library they import always match.
  "inf:plugins:library": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([panelLibraryRequestSchema]),
    response: panelLibrarySchema,
  },
  // The app's own panels whose gate is open now, for a view that carries no
  // copy of this build, as a phone never does (docs/view.md, "The app's own
  // panels on the phone"), pushed whole as `inf:plugins:app-panels` when the
  // set changes; and one of them's compiled files, each with its build pin.
  "inf:plugins:app-panels": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: appPanelsSchema,
  },
  "inf:plugins:app-panel-files": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([appPanelFilesRequestSchema]),
    response: appPanelFilesSchema,
  },
  // What the window did with each panel (docs/personal-panels.md, "Placed
  // on the rail"): drawn, refused and why, sent whenever it changes.
  "inf:plugins:personal:mounts": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([panelMountsSchema]),
    response: okSchema,
  },
  "inf:plugins:invoke": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([
      personalIdSchema,
      z.string().min(1).max(64),
      z.unknown().optional(),
      personalInvokeOptionsSchema.optional(),
    ]),
    response: personalInvokeResultSchema,
  },
  "inf:plugins:db": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([personalStoreRequestSchema]),
    response: personalStoreResponseSchema,
  },
  // The captain's Retry on a panel whose background work the app stopped
  // (INF-2205 piece B): the stop goes and the panel starts again. False when
  // nothing of that panel was stopped.
  "inf:plugins:retry": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([personalIdSchema, personalInvokeOptionsSchema.optional()]),
    response: z.boolean(),
  },
  // The captain's Update panel on a panel whose background work the app
  // refused for an older panel API (INF-2470): the first mate is told and
  // starts the update. False when nothing was told: the panel is not
  // refused, is being built, or was asked already.
  "inf:plugins:update": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([personalIdSchema]),
    response: z.boolean(),
  },
  // Recovery reads metadata separately so an off inventory never mounts a panel.
  "inf:plugins:off-panels": {
    effect: "read",
    surface: "core",
    reach: "home",
    request: z.tuple([]),
    response: z.array(offPanelSchema),
  },
  // The captain's Remove on a panel built in their workspace or added from
  // elsewhere, from its Settings → Panels row or the main window's remove
  // zone, after its question (docs/personal-panels.md, "Fix forward,
  // remove"): the same removal as the first mate's personalize remove. The
  // core reads which kind the panel is; a window on another computer
  // removes it as Remove project does. General names the source while off.
  "inf:plugins:remove": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([personalIdSchema, offPanelSchema.optional()]),
    response: panelRemoveAnswerSchema,
  },
  // The captain's Ask the first mate on a panel whose reads keep failing
  // (docs/personal-panels.md, "Reads that keep failing"): the first mate
  // looks into each failing read not asked about before. False when nothing
  // was told: nothing is failing, or every failing read was asked already.
  "inf:plugins:ask-firstmate": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([personalIdSchema]),
    response: z.boolean(),
  },
  // A piece of a file one of the captain's own panels kept for its pages to
  // show (docs/personal-panels.md, "Files a panel shows"): how the window
  // whose panel page the captain pressed reads it into the app's viewer, or
  // saves it, at most `CARD_FILE_PIECE_BYTES` from an offset, as a card's
  // file is read. Only from that panel's own kept files; nothing is read
  // before that press.
  "inf:plugins:kept-file": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([
      personalIdSchema,
      z.string().regex(PANEL_KEPT_FILE_ID),
      z.number().int().nonnegative(),
    ]),
    response: cardFilePieceSchema,
  },
  // The captain's press of a panel page's Show (`PanelProps.files.show`):
  // opens one view of the panel's kept file in the app's own viewer, judged
  // by its own first bytes, read through `inf:plugins:kept-file`; the view's
  // frame is served until `inf:cards:view-close`.
  "inf:plugins:view-kept-file": {
    effect: "change",
    surface: "host",
    request: z.tuple([personalIdSchema, z.string().regex(PANEL_KEPT_FILE_ID)]),
    response: fileViewAnswerSchema,
  },
  // The viewer's Save to Downloads on a panel's kept file: into Downloads on
  // the computer whose window asked, never over another file.
  "inf:plugins:save-kept-file": {
    effect: "change",
    surface: "host",
    request: z.tuple([personalIdSchema, z.string().regex(PANEL_KEPT_FILE_ID)]),
    response: cardFileSavedSchema,
  },
  // A panel drawing's call on its integrations (docs/integrations.md,
  // "Panels"): list, show or call, over only what its own manifest names,
  // with the answer every caller gets. The core reads the panel's
  // declarations itself; the request names only the panel and the verb.
  "inf:plugins:integrations": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([
      personalIdSchema,
      panelIntegrationsRequestSchema,
      personalInvokeOptionsSchema.optional(),
    ]),
    response: panelIntegrationsResponseSchema,
  },
  // A panel's change to one app setting on the captain's own press in it
  // (docs/ui-plugins.md, "Changing settings"): the core reads the panel's
  // grant again, builds the request as the first mate's action line does,
  // and runs it as the captain, naming the panel on Activity. Any window or
  // phone may ask it (`panel-settings-from-a-view.md`): a shared setting runs
  // as the captain, a window's own goes to the window of the computer that
  // asked, and one that stays with the first mate's computer is refused.
  "inf:plugins:settings:change": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([personalIdSchema, actionNameSchema, z.record(z.string(), z.unknown())]),
    response: z.discriminatedUnion("ok", [
      okSchema,
      z.object({ ok: z.literal(false), text: z.string().min(1) }),
    ]),
  },
  // The captain's Ask again on a panel's integration call that waits on
  // the captain's approval card or that the captain turned down: the card shows again, or a
  // new one goes up. False when that panel has no such ask.
  "inf:plugins:ask-again": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([personalIdSchema, z.string().min(1).max(200), z.string().min(1).max(200)]),
    response: z.boolean(),
  },
  // The frame vehicle (phase 1): the shell serves a template document over
  // its own scheme and hands back where the iframe loads it from, or why it
  // refused a panel (`PANEL_MOUNT_REFUSALS`). A host
  // without a desktop frame would answer with its own vehicle.
  "inf:frames:mount": {
    effect: "change",
    surface: "host",
    request: z.tuple([frameMountRequestSchema]),
    response: frameMountAnswerSchema,
  },
  "inf:frames:unmount": {
    effect: "change",
    surface: "host",
    request: z.tuple([z.string().min(1).max(64)]),
    response: okSchema,
  },
  // The frame watchdog's question to the main process, which every message
  // between the window and a frame passes through: an answer that changes
  // nothing says the main process is running (INF-935).
  "inf:frames:alive": {
    effect: "read",
    surface: "host",
    request: z.tuple([]),
    response: okSchema,
  },
  // The name of the window's frame that holds focus as Chromium itself keeps
  // it (`webContents.focusedFrame`), or null for the window's own page: the
  // page's own record can go on naming another frame (`frameHoldsFocus`).
  "inf:frames:focused": {
    effect: "read",
    surface: "host",
    request: z.tuple([]),
    response: z.string().nullable(),
  },
} as const satisfies Record<string, ChannelDeclaration>;
