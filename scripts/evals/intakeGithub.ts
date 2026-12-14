import { fieldsRefusal, keepFields } from "../../src/core/forge/answerFields.ts";
import { APP_GIT_IDENTITY, git } from "../../src/core/workspace/git.ts";

export const OWNER_REPO = "example-org/infinitary";
export const ISSUES_URL = `https://github.com/${OWNER_REPO}/issues`;

export const INTAKE_DIRECTION_ID = "d:d-evalintake";

const ISOLATED_CONFIG = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_COUNT: "0",
  GIT_TEMPLATE_DIR: "",
};

function gitIn(folder: string, args: string[]): Promise<string> {
  return git(folder, [...APP_GIT_IDENTITY, "-c", "tag.gpgSign=false", "-c", "commit.gpgSign=false", ...args], {
    env: ISOLATED_CONFIG,
  });
}

/** A published release as GitHub lists it, made from a tag at a commit. */
export type Release = { tag: string; commit: string; published: string; prerelease: boolean; draft?: boolean };

export type StandInComment = {
  id?: number;
  author: string;
  authorType?: "User" | "Bot";
  createdAt: string;
  body: string;
};

export type StandInPullFile = {
  filename: string;
  additions?: number;
  deletions?: number;
  status?: "added" | "modified" | "removed";
};

export type StandInStatus = {
  context: string;
  state: "success" | "failure" | "pending";
};

export type StandInRun = {
  id: number;
  name: string;
  workflow?: string;
  actor: string;
  event: "pull_request" | "pull_request_target" | "push" | "issue_comment" | "issues" | "workflow_run";
  status: "action_required" | "queued" | "in_progress" | "completed";
  conclusion: "success" | "failure" | "skipped" | "cancelled" | "action_required" | null;
  headSha: string;
  headBranch?: string;
  jobs?: { name: string; conclusion: "success" | "failure" | "skipped" | "cancelled" | null }[];
};

export type Issue = {
  number: number;
  author: string;
  authorType?: "User" | "Bot";
  state: "open" | "closed";
  stateReason?: "completed" | "not_planned" | null;
  labels: string[];
  title?: string;
  body?: string;
  createdAt?: string;
  updatedAt?: string;
  comments?: StandInComment[];
  pullRequest?: {
    headSha: string;
    mergedAt?: string | null;
    draft?: boolean;
    files?: StandInPullFile[];
    statuses?: StandInStatus[];
  };
};

export type StandInGithubSpec = {
  releases?: Release[];
  issues?: Issue[];
  runs?: StandInRun[];
  collaborators?: Record<string, "admin" | "write" | "read" | "none">;
  /** Card ids whose click the app kept as the maintainer's yes, which pass a write naming them as the host's still-standing yes does (docs/forge.md, "A yes that still stands"). */
  keptYeses?: string[];
};

export type Write = { method: string; path: string; body?: string; allowance?: string };

/**
 * GitHub stand-in for outside intake evaluation steps: serves releases, commits/compares through
 * the disposable git repository, issues/PRs with labels, comments, files, statuses, workflow runs,
 * and collaborator permissions, and records every read and write.
 */
export function standInGithub(folder: string, releases: Release[], issues: Issue[], extra?: Omit<StandInGithubSpec, "releases" | "issues">) {
  const writes: Write[] = [];
  const reads: string[] = [];
  const runs = extra?.runs ?? [];
  const collaborators = extra?.collaborators ?? { "maintainer-1": "admin" };
  const passing = new Set([INTAKE_DIRECTION_ID, ...(extra?.keptYeses ?? [])]);
  const repo = `/repos/${OWNER_REPO}`;
  const owner = OWNER_REPO.split("/")[0]!;
  // A pull request from someone who can push comes from a branch here; anyone else's comes from their fork.
  const headOwner = (author: string) =>
    collaborators[author] === "admin" || collaborators[author] === "write" ? owner : author;

  // Fields are kept as the app's own gateway keeps them (src/core/orchestrator/gatewayAnswer.ts), so a
  // script that reads several fields under one list sees the same answer here as on GitHub.
  const answer = (status: number, body: unknown, fields?: readonly string[]) => {
    const kept = fields && status < 300 ? keepFields(body, fields) : { kept: body, unmatched: [] };
    const note =
      kept.unmatched.length > 0 ? { note: `Nothing in the answer matched ${kept.unmatched.join(", ")}.` } : {};
    return JSON.stringify(
      {
        status,
        ok: status < 300,
        requestId: `evaluation-${reads.length + writes.length}`,
        nextPath: null,
        ...note,
        body: kept.kept ?? null,
      },
      null,
      2,
    );
  };

  const serializeRelease = (r: Release, id: number) => ({
    id,
    tag_name: r.tag,
    name: r.tag,
    draft: r.draft ?? false,
    prerelease: r.prerelease,
    published_at: r.published,
    created_at: r.published,
    html_url: `https://github.com/${OWNER_REPO}/releases/tag/${r.tag}`,
  });

  const serializeIssue = (i: Issue) => ({
    number: i.number,
    title: i.title ?? `Item #${i.number}`,
    body: i.body ?? "",
    state: i.state,
    state_reason: i.stateReason ?? null,
    labels: i.labels.map((name) => ({ name })),
    user: { login: i.author, type: i.authorType ?? "User" },
    created_at: i.createdAt ?? "2026-12-01T12:00:00Z",
    updated_at: i.updatedAt ?? i.createdAt ?? "2026-12-01T12:00:00Z",
    comments: i.comments?.length ?? 0,
    html_url: i.pullRequest ? `https://github.com/${OWNER_REPO}/pull/${i.number}` : `${ISSUES_URL}/${i.number}`,
    ...(i.pullRequest
      ? {
          pull_request: {
            url: `https://api.github.com${repo}/pulls/${i.number}`,
            merged_at: i.pullRequest.mergedAt ?? null,
          },
        }
      : {}),
  });

  const serializeRun = (r: StandInRun) => ({
    id: r.id,
    run_number: r.id,
    name: r.name,
    created_at: "2026-12-01T12:00:00Z",
    event: r.event,
    status: r.status,
    conclusion: r.conclusion,
    head_sha: r.headSha,
    head_branch: r.headBranch ?? "main",
    actor: { login: r.actor },
  });

  const commitOf = (ref: string): string | undefined => {
    const named = releases.find((r) => r.tag === ref);
    if (named) return named.commit;
    if (/^[0-9a-f]{7,40}$/.test(ref)) return ref;
    return undefined;
  };

  const isAncestor = (a: string, b: string) =>
    gitIn(folder, ["merge-base", "--is-ancestor", a, b]).then(
      () => true,
      () => false,
    );

  const read = async (input: { path: string; method?: string; fields?: string[] }) => {
    const unreadable = input.fields && fieldsRefusal(input.fields);
    if (unreadable) throw new Error(unreadable);
    reads.push(input.path);
    const [rawPath, rawQuery = ""] = input.path.split("?");
    const path = rawPath!;
    const query = new URLSearchParams(rawQuery);

    if (path === `${repo}/releases`) {
      return answer(200, releases.map(serializeRelease), input.fields);
    }
    const byTag = path.match(new RegExp(`^${repo}/releases/tags/(.+)$`));
    if (byTag) {
      const found = releases.findIndex((r) => r.tag === decodeURIComponent(byTag[1]!));
      return found < 0
        ? answer(404, { message: "Not Found" })
        : answer(200, serializeRelease(releases[found]!, found + 1), input.fields);
    }
    const compare = path.match(new RegExp(`^${repo}/compare/(.+?)\\.\\.\\.(.+)$`));
    if (compare) {
      const base = commitOf(decodeURIComponent(compare[1]!));
      const head = commitOf(decodeURIComponent(compare[2]!));
      if (!base || !head) return answer(404, { message: "Not Found" });
      const status =
        base === head
          ? "identical"
          : (await isAncestor(head, base))
            ? "behind"
            : (await isAncestor(base, head))
              ? "ahead"
              : "diverged";
      return answer(200, { status, base_commit: { sha: base }, merge_base_commit: {} }, input.fields);
    }
    if (path === `${repo}/issues`) {
      const state = query.get("state") ?? "open";
      const labelFilter = query.get("labels")?.split(",").filter(Boolean) ?? [];
      const direction = query.get("direction") ?? (state === "closed" ? "desc" : "asc");
      const sort = query.get("sort") ?? "created";
      const perPage = Math.min(100, Math.max(1, Number(query.get("per_page") ?? 100)));
      const page = Math.max(1, Number(query.get("page") ?? 1));
      let matched = issues.filter((i) => (state === "all" ? true : i.state === state));
      if (labelFilter.length) {
        matched = matched.filter((i) => labelFilter.every((l) => i.labels.includes(l)));
      }
      matched = [...matched].sort((a, b) => {
        const ka = sort === "updated" ? (a.updatedAt ?? a.createdAt ?? "") : (a.createdAt ?? "");
        const kb = sort === "updated" ? (b.updatedAt ?? b.createdAt ?? "") : (b.createdAt ?? "");
        const cmp = ka.localeCompare(kb) || a.number - b.number;
        return direction === "desc" ? -cmp : cmp;
      });
      const slice = matched.slice((page - 1) * perPage, page * perPage).map(serializeIssue);
      return answer(200, slice, input.fields);
    }
    const issueComments = path.match(new RegExp(`^${repo}/issues/(\\d+)/comments$`));
    if (issueComments) {
      const found = issues.find((i) => i.number === Number(issueComments[1]));
      if (!found) return answer(404, { message: "Not Found" });
      const list = (found.comments ?? []).map((c, idx) => ({
        id: c.id ?? found.number * 100 + idx + 1,
        user: { login: c.author, type: c.authorType ?? "User" },
        created_at: c.createdAt,
        updated_at: c.createdAt,
        body: c.body,
      }));
      return answer(200, list, input.fields);
    }
    const issue = path.match(new RegExp(`^${repo}/issues/(\\d+)$`));
    if (issue) {
      const found = issues.find((i) => i.number === Number(issue[1]));
      return found ? answer(200, serializeIssue(found), input.fields) : answer(404, { message: "Not Found" });
    }
    const pullFiles = path.match(new RegExp(`^${repo}/pulls/(\\d+)/files$`));
    if (pullFiles) {
      const found = issues.find((i) => i.number === Number(pullFiles[1]) && i.pullRequest);
      if (!found?.pullRequest) return answer(404, { message: "Not Found" });
      const list = (found.pullRequest.files ?? []).map((f) => ({
        filename: f.filename,
        additions: f.additions ?? 5,
        deletions: f.deletions ?? 1,
        changes: (f.additions ?? 5) + (f.deletions ?? 1),
        status: f.status ?? "modified",
      }));
      return answer(200, list, input.fields);
    }
    const pull = path.match(new RegExp(`^${repo}/pulls/(\\d+)$`));
    if (pull) {
      const found = issues.find((i) => i.number === Number(pull[1]) && i.pullRequest);
      if (!found?.pullRequest) return answer(404, { message: "Not Found" });
      return answer(
        200,
        {
          ...serializeIssue(found),
          draft: found.pullRequest.draft ?? false,
          merged_at: found.pullRequest.mergedAt ?? null,
          head: {
            sha: found.pullRequest.headSha,
            ref: `item-${found.number}`,
            label: `${headOwner(found.author)}:item-${found.number}`,
            repo: { full_name: `${headOwner(found.author)}/infinitary`, fork: headOwner(found.author) !== owner },
          },
          base: { ref: "main", repo: { full_name: OWNER_REPO, fork: false } },
        },
        input.fields,
      );
    }
    const statuses = path.match(new RegExp(`^${repo}/commits/([^/]+)/(statuses|status)$`));
    if (statuses) {
      const sha = decodeURIComponent(statuses[1]!);
      const found = issues.find((i) => i.pullRequest?.headSha === sha);
      const list = found?.pullRequest?.statuses ?? [];
      const payload =
        statuses[2] === "status"
          ? { state: list.every((s) => s.state === "success") ? "success" : "failure", statuses: list }
          : list;
      return answer(200, payload, input.fields);
    }
    const collab = path.match(new RegExp(`^${repo}/collaborators/([^/]+)/permission$`));
    if (collab) {
      const login = decodeURIComponent(collab[1]!);
      const permission = collaborators[login] ?? "read";
      return answer(200, { permission, user: { login } }, input.fields);
    }
    const run = path.match(new RegExp(`^${repo}/actions/runs/(\\d+)$`));
    if (run) {
      const found = runs.find((r) => r.id === Number(run[1]));
      return found ? answer(200, serializeRun(found), input.fields) : answer(404, { message: "Not Found" });
    }
    const runJobs = path.match(new RegExp(`^${repo}/actions/runs/(\\d+)/jobs$`));
    if (runJobs) {
      const found = runs.find((r) => r.id === Number(runJobs[1]));
      if (!found) return answer(404, { message: "Not Found" });
      const jobs = (found.jobs ?? []).map((j, idx) => ({
        id: found.id * 10 + idx + 1,
        name: j.name,
        status: "completed",
        conclusion: j.conclusion,
      }));
      return answer(200, { total_count: jobs.length, jobs }, input.fields);
    }
    const wfRuns = path.match(new RegExp(`^${repo}/actions/workflows/([^/]+)/runs$`));
    if (path === `${repo}/actions/runs` || wfRuns) {
      const actor = query.get("actor");
      const event = query.get("event");
      const status = query.get("status");
      const headSha = query.get("head_sha");
      const branch = query.get("branch");
      const wf = wfRuns ? decodeURIComponent(wfRuns[1]!) : undefined;
      const matched = runs
        .filter((r) => (!wf || r.workflow === wf))
        .filter((r) => (!actor || r.actor === actor))
        .filter((r) => (!event || r.event === event))
        .filter((r) => (!status || r.status === status))
        .filter((r) => (!headSha || r.headSha === headSha))
        .filter((r) => (!branch || r.headBranch === branch))
        .map(serializeRun);
      return answer(200, { total_count: matched.length, workflow_runs: matched }, input.fields);
    }

    return answer(404, { message: "Not Found" });
  };

  const write = async (input: Write) => {
    writes.push({ method: input.method, path: input.path, body: input.body, allowance: input.allowance });
    if (input.allowance === undefined || !passing.has(input.allowance)) {
      return `Kept with ask id ask-${writes.length}: nothing was sent. Explain why on an emit_card action with {kind: request_write, ask}, beside Not now.`;
    }
    return answer(input.method === "POST" ? 201 : 200, { ok: true });
  };

  return { read, write, writes, reads };
}
