import { z } from "zod";
import { approvalModeSchema, crewActionsViewSchema } from "../approvalMode";
import { claudeCrewModeSchema } from "../claudeCrewMode";
import { appCostLimitViewSchema, costLimitSchema } from "../costLimit";
import { dictationSettingsSchema } from "../dictation";
import { hookFileTextSchema, hooksChangeSchema, hooksViewSchema } from "../hooks";
import { imageGenerationRowSchema, imageGenerationViewSchema } from "../imageGeneration";
import { managedPolicySchema } from "../managedPolicy";
import { workedOwnThemeSchema } from "../ownColorThemes";
import {
  ownListChangeSchema,
  ownListJoinedSchema,
  ownListRemovalSchema,
  ownListSchema,
} from "../ownList";
import { panelSettingNamesSchema } from "../panelSettingNames";
import {
  appearanceSchema,
  crewGroupingSchema,
  layoutMoveSchema,
  layoutSchema,
  personalPanelsSchema,
  shellPreferencesSchema,
} from "../preferences";
import { runbookViewSchema } from "../runbooks";
import {
  phoneDiagnosticSchema,
  sharingAskAnswerSchema,
  sharingChannelSchema,
  sharingPreviewSchema,
  sharingViewSchema,
} from "../sharing";
import { settingsShowSchema } from "../showActions";
import { summaryPointSchema, summaryPointViewSchema } from "../summaryPoint";
import { tagCheckChangeSchema, tagCheckReadSchema, tagCheckViewSchema } from "../tagCheck";
import { tagSuggestionRequestSchema, tagSuggestionResultSchema } from "../tagSuggestion";
import { projectTagChangeResultSchema, projectTagChangeSchema } from "../tags";
import { projectViewSchema } from "../tasks";
import {
  usageConnectionSavedSchema,
  usageConnectionSaveSchema,
  usageConnectionViewSchema,
} from "../usageConnection";
import {
  searchServiceSchema,
  webSearchAddedSchema,
  webSearchRowSchema,
  webSearchViewSchema,
} from "../webSearch";
import { type ChannelDeclaration, okSchema } from "./common";

/** Projects and the window's settings: look, layout, panels, sharing, dictation, runbooks and notifications. */
export const settingsChannels = {
  // The first mate's computer's administrator policy, for Settings' rows Set
  // by your organization (docs/managed-policy.md); `inf:policy` pushes each change.
  "inf:policy:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: managedPolicySchema,
  },
  // How a Claude Code policy on the first mate's computer sets the mode
  // Claude runs in, read when Settings opens (docs/harness-policies.md);
  // null when that computer's Claude settings cannot be read.
  "inf:claude-policy:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: claudeCrewModeSchema.nullable(),
  },
  "inf:projects:list": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: z.array(projectViewSchema),
  },
  // A project of several repositories takes a name of its own (INF-4220,
  // `project-repositories-settings.md`); a project of one is named with its
  // repository through `inf:repos:configure`.
  "inf:projects:rename": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([z.string().min(1), z.string().trim().min(1)]),
    response: z.object({ id: z.string(), name: z.string(), was: z.string() }),
  },
  // A project's own tags (docs/task-tags.md, `project-tags.md`): add one,
  // edit its name or description, or remove it from every task. Settings
  // and the first mate's `project-tags` line share it; a refusal throws
  // its words, and nothing is written.
  "inf:projects:tags": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([projectTagChangeSchema]),
    response: projectTagChangeResultSchema,
  },
  // Suggest tags (docs/task-tags.md, "Suggesting tags", `suggest-tags.md`):
  // a project with no tags asks the first mate for some, with the person's
  // words as their own message and a typed note beside them. A refusal
  // answers its typed reason, and nothing is sent.
  "inf:projects:suggest-tags": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([tagSuggestionRequestSchema]),
    response: tagSuggestionResultSchema,
  },
  // Check existing tasks (docs/task-tags.md, `tag-check.md`): each project
  // with tags, or the one named with the tags to count for, as its Tags
  // group draws it. Settings and the first mate's `project-tag-check` line
  // read it.
  "inf:projects:tag-checks": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([tagCheckReadSchema.optional()]),
    response: z.array(tagCheckViewSchema),
  },
  // Start or stop a project's check; a refusal throws its words.
  "inf:projects:tag-check": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([tagCheckChangeSchema]),
    response: tagCheckViewSchema,
  },
  // The captain's presentation choices, held by the core so a fresh window
  // profile cannot forget them (src/shared/preferences.ts).
  // The first mate's show-settings (primitives/app-actions.md): the
  // captain's window opens Settings on the section and item, as a panel's
  // point.openSettings does, and nothing is stored.
  "inf:settings:show": {
    effect: "change",
    surface: "core",
    reach: "home",
    request: z.tuple([settingsShowSchema]),
    response: okSchema,
  },
  "inf:settings:appearance:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: appearanceSchema,
  },
  // The person's own color themes worked out, for a view that holds none of
  // the math, as the phone draws them under Yours (`own-themes-worked.md`).
  "inf:settings:own-themes:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: z.strictObject({ themes: z.array(workedOwnThemeSchema) }),
  },
  // The person's own styles and color themes, one list kept here and shown by
  // every window (`shared-own-list.md`; docs/themes.md, "Your own themes").
  "inf:settings:own-list:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: ownListSchema,
  },
  // Either half replaced whole: the first mate's own-style and own-theme lines.
  "inf:settings:own-list:set": {
    effect: "change",
    surface: "core",
    reach: "home",
    request: z.tuple([ownListChangeSchema]),
    response: ownListSchema,
  },
  // Remove in any window's Settings.
  "inf:settings:own-list:remove": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([ownListRemovalSchema]),
    response: ownListSchema,
  },
  // A computer's own list joining this one, once, on its first connect after the update.
  "inf:settings:own-list:join": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([ownListSchema]),
    response: ownListJoinedSchema,
  },
  "inf:settings:appearance:set": {
    effect: "change",
    surface: "core",
    reach: "home",
    request: z.tuple([appearanceSchema]),
    response: appearanceSchema,
  },
  // The look's crew grouping alone (`crew-grouping`), which the phone's
  // Appearance reads and sets: the home's look is not the phone's own.
  "inf:settings:crew-grouping:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: z.strictObject({ grouping: crewGroupingSchema }),
  },
  "inf:settings:crew-grouping:set": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([z.strictObject({ grouping: crewGroupingSchema })]),
    response: z.strictObject({ grouping: crewGroupingSchema }),
  },
  // The settings a panel reads (`settings.current`, primitives/live-reads.md):
  // each named line's panel value, by name, and never a line without one.
  "inf:settings:current": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([panelSettingNamesSchema]),
    response: z.record(z.string(), z.record(z.string(), z.unknown())),
  },
  "inf:settings:layout:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: layoutSchema,
  },
  "inf:settings:layout:set": {
    effect: "change",
    surface: "core",
    reach: "home",
    request: z.tuple([layoutSchema, layoutMoveSchema.optional()]),
    response: layoutSchema,
  },
  // The host-owned switch over the captain's own panels (talk-to-personalize
  // Step 5). Only the window writes it, and only `enabled`: the reason is
  // the core's - `captain` here, `safe-mode` when a boot decides it.
  "inf:settings:panels:set": {
    effect: "change",
    surface: "core",
    reach: "home",
    request: z.tuple([z.boolean()]),
    response: personalPanelsSchema,
  },
  // Every preference as ONE value, the `shell.preferences` read
  // (talk-to-personalize Step 1): what the host applies to the window on
  // the captain's behalf, pushed whole on every write, whoever wrote it.
  "inf:shell:preferences": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: shellPreferencesSchema,
  },
  // The two switches (roadmap 1.4, `src/shared/sharing.ts`): what may leave
  // this machine for us. The window sets a switch, says the payload was
  // viewed, reads the payload, and answers the one-time ask; every write
  // pushes the whole view as `inf:sharing`.
  "inf:settings:sharing:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: sharingViewSchema,
  },
  "inf:settings:sharing:set": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([sharingChannelSchema, z.boolean()]),
    response: sharingViewSchema,
  },
  "inf:settings:sharing:viewed": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([sharingChannelSchema]),
    response: sharingViewSchema,
  },
  "inf:settings:sharing:preview": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: sharingPreviewSchema,
  },
  "inf:settings:sharing:ask": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([sharingAskAnswerSchema]),
    response: sharingViewSchema,
  },
  // A paired phone hands one of its usage events to its computer, which
  // sends it only while its own Diagnostics would (docs/sharing.md, "A
  // phone's events"). The answer says nothing of the switch.
  "inf:settings:sharing:phone": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([phoneDiagnosticSchema]),
    response: z.null(),
  },
  "inf:settings:dictation:get": {
    effect: "read",
    surface: "core",
    reach: "home",
    request: z.tuple([]),
    response: dictationSettingsSchema,
  },
  "inf:settings:dictation:set": {
    effect: "change",
    surface: "core",
    reach: "home",
    request: z.tuple([dictationSettingsSchema]),
    response: dictationSettingsSchema,
  },
  "inf:settings:runbooks:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: z.array(runbookViewSchema),
  },
  "inf:settings:runbooks:copy": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([z.string(), z.string(), z.string().min(1)]),
    response: z.array(runbookViewSchema),
  },
  "inf:settings:runbooks:set": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([z.string(), z.boolean()]),
    response: z.array(runbookViewSchema),
  },
  /** Settings, General's Crew actions row (docs/managed-policy.md, "Approval modes"). */
  "inf:settings:crew-actions:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: crewActionsViewSchema,
  },
  "inf:settings:crew-actions:set": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([approvalModeSchema]),
    response: crewActionsViewSchema,
  },
  /**
   * Settings, General's Hooks row (docs/hooks.md): the switch, every hook
   * found with its state, and the hooks written in Settings.
   */
  "inf:settings:hooks:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: hooksViewSchema,
  },
  /** A file a listed hook names, by the hook's id and the file's fingerprint, for the person to read. */
  "inf:settings:hooks:file": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([z.string().min(1).max(128), z.string().regex(/^[0-9a-f]{64}$/)]),
    response: hookFileTextSchema,
  },
  /** The person's change to the Hooks row, answered with the row as it stands after; a refused one says why. */
  "inf:settings:hooks:change": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([hooksChangeSchema]),
    response: hooksViewSchema,
  },
  "inf:settings:summary-point:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: summaryPointViewSchema,
  },
  "inf:settings:summary-point:set": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([summaryPointSchema]),
    response: summaryPointViewSchema,
  },
  /** The Web search list (docs/web-search.md): its rows and their switches. */
  "inf:settings:web-search:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: webSearchViewSchema,
  },
  "inf:settings:web-search:set": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([webSearchRowSchema, z.boolean()]),
    response: webSearchViewSchema,
  },
  /** The Image generation list (docs/image-generation.md): its rows and their switches. */
  "inf:settings:image-generation:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: imageGenerationViewSchema,
  },
  "inf:settings:image-generation:set": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([imageGenerationRowSchema, z.boolean()]),
    response: imageGenerationViewSchema,
  },
  /**
   * Adds a search service with the person's key, kept in Secrets and never
   * answered back (`web-search-services.md`).
   */
  "inf:settings:web-search:add": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([searchServiceSchema, z.string().max(4096)]),
    response: webSearchAddedSchema,
  },
  /** Removes an added search service and forgets its key. */
  "inf:settings:web-search:remove": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([searchServiceSchema]),
    response: webSearchViewSchema,
  },
  "inf:settings:personal-resources:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: z.boolean(),
  },
  "inf:settings:personal-resources:set": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([z.boolean()]),
    response: z.boolean(),
  },
  // The app's own cost limit for each task, and how many recent tasks it would have asked about (docs/usage.md, "The cost limit").
  "inf:settings:cost-limit:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: appCostLimitViewSchema,
  },
  "inf:settings:cost-limit:set": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([costLimitSchema]),
    response: appCostLimitViewSchema,
  },
  // The reporting connection the person adds, beside custom API connections (docs/usage-report.md, "The person's reporting connection").
  "inf:settings:usage-connection:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: usageConnectionViewSchema,
  },
  "inf:settings:usage-connection:save": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([usageConnectionSaveSchema]),
    response: usageConnectionSavedSchema,
  },
  "inf:settings:usage-connection:remove": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: usageConnectionViewSchema,
  },
  // A view of this Mac follows the switch for its own notifications (docs/view.md).
  "inf:settings:notifications:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: z.boolean(),
  },
  "inf:settings:notifications:set": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([z.boolean()]),
    response: z.boolean(),
  },
} as const satisfies Record<string, ChannelDeclaration>;
