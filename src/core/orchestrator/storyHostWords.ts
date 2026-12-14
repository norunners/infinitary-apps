import {
  CHANGE_REQUEST_HOSTS,
  type ChangeRequestKind,
  changeRequestKind,
} from "@shared/forgeKinds";
import type { Forge } from "../forge";

/** What each kind calls the two branches a change joins, in its one-open-change rule. */
// i18n-exempt: a tool answer served to the crewmate, not shown to a person
const BRANCH_PAIR_WORDS: Record<ChangeRequestKind, string> = {
  github: "head and base",
  gitlab: "source and target branch",
  bitbucket: "source and destination branch",
};

/** The host's own words in a crewmate's tool text: GitHub's pull request, GitLab's merge request. */
export function hostWords(forge: Forge): { place: string; change: string; oneOpen: string } {
  const place = forge.place ?? "the project's host";
  const kind = changeRequestKind(forge.kind) ?? "github";
  const change = CHANGE_REQUEST_HOSTS[kind].changeWord;
  return {
    place,
    change,
    oneOpen: `${place} permits only one open ${change} for this ${BRANCH_PAIR_WORDS[kind]}`,
  };
}
