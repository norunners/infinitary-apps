import { fixedHoldWords } from "@shared/holds";
import { type AppToolWordsMode, appTool } from "../axi/appToolWords";
import type { ApiDialect, ApiRoute } from "./api";
import { ForgeError } from "./forge";

/** Raw API writes never substitute for the version-pinned merge card. */
export function mergeWriteRefusal(mode?: AppToolWordsMode): string {
  return `Merging or moving or deleting the default branch requires the merge card. Prepare a review with ${appTool("check_change", mode)} pull, then ask on your merge card; ${appTool("github_write", mode)} cannot send it. ${fixedHoldWords("recorded-path")}`;
}

export const MERGE_WRITE_REFUSAL = mergeWriteRefusal("tools");

type WriteGrammar = {
  /** A merge, or a branch update the merge card owns. */
  merges: (rest: string) => boolean;
  /**
   * The branch a write moves, read from its path, body or query; undefined
   * when it moves none, or when the grammar already judged it in full.
   */
  branchOf: (write: {
    rest: string;
    data: Record<string, unknown>;
    query: URLSearchParams;
    readDefault: () => Promise<string>;
    protectedNames: () => Promise<ReadonlySet<string>>;
    refuse: () => never;
  }) => Promise<string | undefined>;
};

const WRITE_GRAMMAR: Record<ApiDialect, WriteGrammar> = {
  github: {
    merges: (rest) =>
      /^pulls\/\d+\/(?:merge(?:-async)?|update-branch)(?:\/|$)/.test(rest) ||
      rest === "merges" ||
      rest === "merge-upstream",
    branchOf: async ({ rest, data, readDefault, protectedNames, refuse }) => {
      if (/^git\/refs\/heads\//.test(rest)) return rest.slice("git/refs/heads/".length);
      if (rest === "git/refs" && typeof data.ref === "string" && data.ref.startsWith("refs/heads/"))
        return data.ref.slice("refs/heads/".length);
      if (/^branches\/.+\/rename$/.test(rest)) {
        const branch = rest.slice("branches/".length, -"/rename".length);
        // Renaming onto the default branch or the working branch is also a move.
        const names = await protectedNames();
        if (names.has(branch) || (typeof data.new_name === "string" && names.has(data.new_name)))
          refuse();
        return undefined;
      }
      // GitHub's contents writes take branch from JSON, not a query parameter.
      if (/^contents(?:\/|$)/.test(rest))
        return typeof data.branch === "string" ? data.branch : await readDefault();
      return undefined;
    },
  },
  gitlab: {
    merges: (rest) => /^merge_requests\/\d+\/merge(?:\/|$)/.test(rest),
    branchOf: async ({ rest, data, query, readDefault }) => {
      if (/^repository\/branches\//.test(rest)) return rest.slice("repository/branches/".length);
      if (/^repository\/(?:commits|files(?:\/|$))/.test(rest)) {
        const branchInput = data.branch ?? query.get("branch");
        return typeof branchInput === "string" ? branchInput : await readDefault();
      }
      if (rest === "repository/branches" && typeof data.branch === "string") return data.branch;
      return undefined;
    },
  },
  bitbucket: {
    merges: (rest) => /^pullrequests\/\d+\/merge(?:\/|$)/.test(rest),
    branchOf: async ({ rest, data, query, readDefault, refuse }) => {
      // The repository's own write names its main branch in `mainbranch`.
      if (rest === "" && "mainbranch" in data) refuse();
      if (/^refs\/branches\/.+/.test(rest)) return rest.slice("refs/branches/".length);
      if (rest === "refs/branches" && typeof data.name === "string") return data.name;
      // A commit through `src` lands on the branch it names, or the main branch.
      if (rest === "src") {
        const branchInput = data.branch ?? query.get("branch");
        return typeof branchInput === "string" ? branchInput : await readDefault();
      }
      return undefined;
    },
  },
  // Data Center's paths name their API first: `api/pull-requests/3/merge`.
  "bitbucket-data-center": {
    // Auto-merge (8.15+) merges later at whatever version is there; ref sync
    // brings a fork's branch up to date with its origin, as merge-upstream does.
    merges: (rest) =>
      /^api\/pull-requests\/\d+\/(?:merge|auto-merge)(?:\/|$)/.test(rest) ||
      /^git\/pull-requests\/\d+\/rebase(?:\/|$)/.test(rest) ||
      rest === "sync/synchronize",
    branchOf: async ({ rest, data, query, readDefault, refuse }) => {
      // The repository's own write names its main branch in `defaultBranch`.
      if (rest === "api" && "defaultBranch" in data) refuse();
      if (rest === "api/default-branch" || rest === "api/branches/default") refuse();
      if ((rest === "branch-utils/branches" || rest === "api/branches") && "name" in data)
        return typeof data.name === "string" ? data.name : refuse();
      // A commit through `browse` lands on the branch it names, or the main branch.
      if (/^api\/browse(?:\/|$)/.test(rest)) {
        const branchInput = data.branch ?? query.get("branch");
        return typeof branchInput === "string" ? branchInput : await readDefault();
      }
      return undefined;
    },
  },
};

/**
 * Recognize typed API operations, not the crewmate's words. Scope and path
 * validation run first. Read the default branch fresh only for a write that
 * could move it; an unreadable destination refuses the write, never guesses.
 */
export async function guardApiWrite(
  kind: ApiDialect,
  route: ApiRoute,
  body: unknown,
  defaultBranch: () => Promise<string>,
  /** Branch names protected as the default branch is, such as the working branch. */
  alsoProtected?: () => Promise<readonly string[]>,
): Promise<void> {
  const rest = route.rest
    .split("/")
    .map((part) => decodeURIComponent(part))
    .join("/")
    .replace(/\/+$/, "");
  const data = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  let destination: Promise<string> | undefined;
  const readDefault = () =>
    (destination ??= defaultBranch().catch((caught: unknown) => {
      if (caught instanceof ForgeError && caught.failure === "sign-in") throw caught;
      throw new ForgeError(
        "refused",
        `The default branch could not be read. ${mergeWriteRefusal()}`,
      );
    }));
  const refuse = (): never => {
    throw new ForgeError("refused", mergeWriteRefusal());
  };
  const protectedNames = async () => {
    const names = new Set<string>([await readDefault()]);
    for (const name of (await alsoProtected?.()) ?? []) {
      const trimmed = name.trim();
      if (trimmed) names.add(trimmed);
    }
    return names;
  };
  const grammar = WRITE_GRAMMAR[kind];
  if (grammar.merges(rest) || (rest === "" && "default_branch" in data)) refuse();
  const branch = await grammar.branchOf({
    rest,
    data,
    query: new URLSearchParams(route.path.split("?")[1]),
    readDefault,
    protectedNames,
    refuse,
  });
  if (branch !== undefined) {
    const name = branch.replace(/^refs\/heads\//, "");
    if (name === "HEAD" || (await protectedNames()).has(name)) refuse();
  }
}
