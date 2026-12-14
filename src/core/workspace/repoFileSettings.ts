import * as m from "@shared/i18n/messages.generated";
import {
  type AppliedFileSettings,
  appliedFileSettingsSchema,
  PROJECT_SETTINGS_PATH,
  type ProjectFileSettingKey,
  type ProjectFileSettings,
  settingKeysOf,
} from "@shared/projectFiles";
import type { RepoPolicyPatch, RepoView } from "@shared/repos";

/**
 * A repository's settings from its own `.infinitary/settings.json`
 * (docs/project-files.md, "Settings"), laid over the app's own saved row.
 * A key the applied file sets wins; a key it leaves out keeps the app's
 * saved value, which the file never overwrites, so removing a key returns
 * that value.
 */

/** The applied settings saved on a repository's row; a garbled value reads as none. */
export function appliedFileSettingsOf(
  json: string | null | undefined,
): AppliedFileSettings | undefined {
  if (!json) return undefined;
  try {
    const parsed = appliedFileSettingsSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The repository as every reader takes it: the app's saved view with the
 * applied file's values over it, and what Settings shows of the file. The
 * personal workspace reads no project files.
 */
export function withFileSettings(
  saved: RepoView,
  applied: AppliedFileSettings | undefined,
  pending: { commit: string; settings: ProjectFileSettings } | undefined,
): RepoView {
  if (saved.kind === "personal") return saved;
  const set = applied?.settings ?? {};
  if (settingKeysOf(set).length === 0 && !pending) return saved;
  const { noChecks, ...rest } = saved;
  const checksOff =
    set.requireChecks === undefined
      ? noChecks
      : set.requireChecks
        ? undefined
        : { at: applied?.at ?? 0 };
  return {
    ...rest,
    ...(set.scope !== undefined ? { scope: set.scope } : {}),
    ...(set.rigor !== undefined ? { rigor: set.rigor } : {}),
    ...(set.workingBranch !== undefined ? { workingBranch: set.workingBranch } : {}),
    ...(checksOff ? { noChecks: checksOff } : {}),
    fileSettings: {
      ...(applied ? { commit: applied.commit } : {}),
      settings: set,
      saved: {
        scope: saved.scope ?? null,
        rigor: saved.rigor,
        requireChecks: !noChecks,
        workingBranch: saved.workingBranch ?? null,
      },
      ...(pending ? { pending } : {}),
    },
  };
}

/** Whether the repository's applied file sets `key`. */
export function fileManages(repo: RepoView, key: ProjectFileSettingKey): boolean {
  return repo.fileSettings?.settings[key] !== undefined;
}

/**
 * Why a patch may not change what the repository's file sets, naming the
 * file, or undefined. A patch that sends a file-set value unchanged passes,
 * as a form that sends every field does.
 */
export function fileSettingsRefusal(repo: RepoView, changes: RepoPolicyPatch): string | undefined {
  const changed: ProjectFileSettingKey[] = [];
  if (changes.scope !== undefined && fileManages(repo, "scope") && changes.scope !== repo.scope)
    changed.push("scope");
  if (changes.rigor !== undefined && fileManages(repo, "rigor") && changes.rigor !== repo.rigor)
    changed.push("rigor");
  if (
    changes.requireChecks !== undefined &&
    fileManages(repo, "requireChecks") &&
    changes.requireChecks === !!repo.noChecks
  )
    changed.push("requireChecks");
  if (
    changes.workingBranch !== undefined &&
    fileManages(repo, "workingBranch") &&
    changes.workingBranch?.trim() !== repo.workingBranch
  )
    changed.push("workingBranch");
  if (changed.length === 0) return undefined;
  return m.projectFilesSettingsRefused({
    path: PROJECT_SETTINGS_PATH,
    keys: changed.join(", "),
    repository: repo.name,
  });
}
