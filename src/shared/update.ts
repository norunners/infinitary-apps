import { z } from "zod";
import { updateChannelSchema } from "./updateChannel";
import { UPDATE_PROBLEMS } from "./updateWords";

/** Which updates an installation is offered, in a module of its own the release's feed writer loads. */
export { type UpdateChannel, updateChannelSchema } from "./updateChannel";

/**
 * What the crew's work is doing around this computer's own update
 * (docs/alpha.md, "Saving work before an update"): `saving` while running
 * work stops where nothing is lost, before the copy is replaced; `resuming`
 * after the restart, until each turn the update stopped has started again.
 */
export const updateWorkSchema = z.object({
  state: z.enum(["saving", "resuming"]),
  /**
   * Saving: each task whose running work the update waits for, by its
   * title. Resuming: each task whose work has not started again.
   */
  tasks: z.array(z.string()),
  /**
   * Saving: when the save's limit passes (`UPDATE_SAVE_LIMIT_MS`), in
   * milliseconds since the epoch, after which the update is let go.
   * Absent from an older core, and from a save with no limit.
   */
  until: z.number().optional(),
});
export type UpdateWork = z.infer<typeof updateWorkSchema>;

/**
 * An update its save let go at its limit, naming each task whose running work
 * it still waited for then. Only a copy from before the limit cut what still
 * ran (`UPDATE_SAVE_LIMIT_MS`) sends it; nothing reads it, and its fields stay
 * so a published shape keeps parsing (`update-save-limit.md`).
 */
export const updateLetGoSchema = z.object({ tasks: z.array(z.string()) });
export type UpdateLetGo = z.infer<typeof updateLetGoSchema>;

/**
 * How an install is asked. `now` comes only from a view from before the
 * save's limit cut what still ran, and is read as a plain install.
 */
export const updateInstallOptionsSchema = z.strictObject({
  now: z.literal(true).optional(),
  /**
   * The person ticked "From now on, install updates with no password" beside
   * Install on this computer's own Version row (`linux-password-free-updates.md`):
   * the system asks the password once to allow Infinitary's own updater,
   * then this install and every later one runs it with none. Only this
   * computer's own window sends it; a view's install never does.
   */
  allowPasswordFree: z.literal(true).optional(),
});
export type UpdateInstallOptions = z.infer<typeof updateInstallOptionsSchema>;

export const updateStatusSchema = z.object({
  currentVersion: z.string(),
  /** The subscription the status was read for. */
  channel: updateChannelSchema,
  latestVersion: z.string().nullable(),
  updateAvailable: z.boolean(),
  releaseUrl: z.string().nullable(),
  /**
   * The command that installs the offered version by hand, shown selectable
   * in the panel: the installed channel's cask upgrade on a Mac, the package
   * manager's on Arch or NixOS, or the system installer's when installing
   * from the app could not finish. Empty when there is none.
   */
  upgradeCommand: z.string(),
  /**
   * Present when the app installs the offered version itself (a deb, an rpm
   * or an AppImage on Linux; docs/alpha.md "Updates on Linux").
   */
  install: z
    .object({
      /** The system asks for the person's password before it installs. */
      asksPassword: z.boolean(),
      /** A Mac update downloads, verifies and restarts only after consent. */
      restarts: z.boolean().optional(),
    })
    .optional(),
  /**
   * A deb or rpm whose package ships Infinitary's own updater
   * (docs/linux-packages.md, "Updates with no password";
   * `linux-password-free-updates.md`): `on` when this account may run it
   * with no password now, and `line`, the one command that allows it at
   * the computer, with no screen too. Absent for every other copy.
   */
  passwordFree: z.object({ on: z.boolean(), line: z.string() }).optional(),
  /** The local app owns a persistent choice, independently of the installed version. */
  channelChoice: z.boolean().optional(),
  phase: z.enum(["idle", "checking", "downloading", "installing", "ready", "error"]).optional(),
  percent: z.number().min(0).max(100).optional(),
  problem: z.string().optional(),
  notice: z.string().optional(),
  /**
   * When the release source last answered a check, in milliseconds since the
   * epoch: the up-to-date line says how long ago (docs/alpha.md "Update
   * channels"). Absent before a first answer, and from an older core.
   */
  checkedAt: z.number().optional(),
  /** The crew's work around this update, while there is any to save or resume. */
  work: updateWorkSchema.optional(),
  /** Sent only by an older core (`updateLetGoSchema`). */
  letGo: updateLetGoSchema.optional(),
  /**
   * A copy run from source by `pnpm dev`'s starter (docs/alpha.md, "Updates
   * from source"): the branch it follows where the project lives, how many
   * commits that branch has that this copy lacks, and, when it has some,
   * why the copy cannot move forward to them. Its versions are short
   * commits. Absent for an installed copy, and from an older core.
   */
  source: z
    .object({
      branch: z.string(),
      behind: z.number().int().min(0),
      held: z.enum(["edited", "ahead"]).optional(),
    })
    .optional(),
  /**
   * The paired phone or Mac, by its name, that started the update under way
   * (`home-update.md`): the notice says so, beside Update later.
   */
  askedFrom: z.string().optional(),
  /**
   * The channel is set by this computer's administrator policy
   * (`updateChannel`, docs/managed-policy.md; `policy-locked-values.md`):
   * `channel` is the policy's, no choice changes it, and `sources` are the
   * policy's sources that set it, each by its kind and where it lives, its
   * policy addresses among them.
   * `cask` is the Homebrew cask a Homebrew copy follows. Absent with no
   * such policy, and from an older core.
   */
  channelLock: z
    .object({
      sources: z
        .array(z.object({ kind: z.string().max(64), location: z.string().max(4096) }))
        // POLICY_SOURCES_MAX plus POLICY_ADDRESSES_MAX, typed here because
        // importing ./managedPolicy carries its runbook schemas into the
        // phone's bundles; channelLock.test.ts holds the two equal.
        .max(144),
      cask: z.string().max(256).optional(),
    })
    .optional(),
});
export type UpdateStatus = z.infer<typeof updateStatusSchema>;

/** How installing the offered version ended, when the app is still running to say. */
export const updateInstallResultSchema = z.union([
  z.object({ ok: z.literal(true) }),
  z.object({
    ok: z.literal(false),
    /** What happened and what to do, in the panel's own words. */
    problem: z.string(),
    /**
     * The person chose Update later while work was saved: nothing went
     * wrong, the update waits and the work carries on.
     */
    later: z.literal(true).optional(),
  }),
]);
export type UpdateInstallResult = z.infer<typeof updateInstallResultSchema>;

export const presenceSettingsSchema = z.object({
  startAtLogin: z.boolean(),
  showInDock: z.boolean(),
});
export type PresenceSettings = z.infer<typeof presenceSettingsSchema>;

/**
 * A copy whose installation the app could not confirm cannot check for
 * updates: it keeps its explanation and the releases page, and the app
 * menu's Check for Updates… is greyed out.
 */
export const checksUpdates = (status: UpdateStatus | null): boolean =>
  status?.problem !== UPDATE_PROBLEMS.unknownInstallation;
