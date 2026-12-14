import type { RepoView } from "@shared/repos";
import { SCRATCH_PROJECT_NAME } from "../storage/projectStore";
import type { RepoRegistry } from "../workspace/repoRegistry";

/** The most passing ids a refusal lists when nothing the caller passed points at one. */
const LISTED_AT_MOST = 12;

/**
 * The refusal for a repo_id the registry does not hold. It carries what
 * passes (INF-9094): the repo_id of each repository the asked value names -
 * by the repository's name, its project's name or key, or a value holding
 * its id, such as `proj-<id>` - or, when it names none, every repo_id here.
 * It also says what leaving repo_id out does, because the spawn tool's own
 * description is kept short by the prompt's size budget
 * (`contract-revisions/folder-work.md`) and an agent that read only that
 * filed a project's work in Scratch.
 */
export function unknownRepoRefusal(
  asked: string,
  repos: Pick<RepoRegistry, "list" | "projectOf">,
): string {
  const all = repos.list();
  const named = all.filter((repo) => names(asked, repo, repos.projectOf(repo.id)));
  const shown = (named.length > 0 ? named : all).slice(0, LISTED_AT_MOST);
  const passing = shown.map((repo) => `${repo.id} (${repo.name})`).join(", ");
  // i18n-exempt: a tool refusal the first mate reads, served in English
  const pass =
    shown.length === 0
      ? ""
      : named.length > 0
        ? ` It names ${passing}: pass ${named.length === 1 ? "that repo_id" : "one of those repo_ids"}.`
        : ` The repo_ids that pass: ${passing}.`;
  // i18n-exempt: a tool refusal the first mate reads, served in English
  return `Unknown repo_id "${asked}".${pass} Leaving repo_id out files the task in ${SCRATCH_PROJECT_NAME}, the personal workspace, not in any project.`;
}

function names(
  asked: string,
  repo: RepoView,
  project: { key: string; name: string } | undefined,
): boolean {
  const value = asked.trim().toLowerCase();
  if (!value) return false;
  const words = [repo.name, project?.name, project?.key].filter((word): word is string => !!word);
  return (
    words.some((word) => word.toLowerCase() === value) || value.includes(repo.id.toLowerCase())
  );
}
