import type { ProjectFileSettings, ProjectSettingChange } from "@shared/projectFiles";
import type { RepoView } from "@shared/repos";
import { contractChange, listsChange } from "./contractChanges";

/**
 * A working branch from a repository's own settings file
 * (`project-file-working-branch.md`). A side from before the change reads a
 * file's settings and a change's setting keys as closed sets, so one
 * `workingBranch` would leave every answer carrying a repository, or a
 * task's revision, unreadable there.
 */
export const PROJECT_FILE_WORKING_BRANCH = contractChange("project-file-working-branch");

/** The answers that carry whole repositories, each as its channel answers it. */
const REPO_ANSWERS: Record<
  string,
  (value: unknown, each: (repo: RepoView) => RepoView) => unknown
> = {
  "inf:repos:list": (value, each) => (Array.isArray(value) ? value.map(each) : value),
  "inf:repos:configure": (value, each) => each(value as RepoView),
  "inf:repos:apply-file-settings": (value, each) => each(value as RepoView),
  "inf:devices:runs-on": (value, each) => each(value as RepoView),
  "inf:repos:setup": (value, each) => {
    const result = value as { repo?: RepoView };
    return result?.repo ? { ...result, repo: each(result.repo) } : value;
  },
};

function withoutBranch(settings: ProjectFileSettings): ProjectFileSettings {
  const { workingBranch: _branch, ...rest } = settings;
  return rest;
}

/**
 * A repository as a view from before the change reads it: its effective
 * `workingBranch` stays, which that view shows in its own field and whose
 * edit the home refuses, naming the file. A waiting change that moves the
 * branch is left out, since Apply there would take a value that view never
 * showed; a newer view still applies it.
 */
function olderRepo(repo: RepoView): RepoView {
  const file = repo?.fileSettings;
  if (!file) return repo;
  const { pending, ...rest } = file;
  const keepPending = pending && pending.settings.workingBranch === file.settings.workingBranch;
  return {
    ...repo,
    fileSettings: {
      ...rest,
      settings: withoutBranch(file.settings),
      ...(keepPending
        ? { pending: { ...pending, settings: withoutBranch(pending.settings) } }
        : {}),
    },
  };
}

/** An answer as `changes`' view reads it. */
export function reposFor(
  channel: string,
  value: unknown,
  changes: readonly string[] | null | undefined,
): unknown {
  const shape = REPO_ANSWERS[channel];
  if (!shape || value == null || listsChange(changes, PROJECT_FILE_WORKING_BRANCH)) return value;
  return shape(value, olderRepo);
}

/**
 * A task's revision as `homeChanges`' home reads it: a home from before the
 * change reads a setting's key as a closed set, so the working branch's line
 * is left out and the card names the others.
 */
export function revisionFor<T>(answer: T, homeChanges: readonly string[] | null | undefined): T {
  const lines = (answer as { changeLines?: { projectSettings?: ProjectSettingChange[] } })
    ?.changeLines;
  if (!lines?.projectSettings || listsChange(homeChanges, PROJECT_FILE_WORKING_BRANCH))
    return answer;
  const projectSettings = lines.projectSettings.filter((one) => one.key !== "workingBranch");
  const { projectSettings: _all, ...rest } = lines;
  return {
    ...answer,
    changeLines: { ...rest, ...(projectSettings.length ? { projectSettings } : {}) },
  } as T;
}
