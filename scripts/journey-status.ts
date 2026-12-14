import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { affected, named, requested } from "./affected-journeys.ts";

/**
 * The commit status that holds a pushed task branch until the journeys its
 * chooser names pass at its version (docs/testing.md, "What a task branch
 * requests"; INF-10224's weekly audit, the captain's pick "Hold a change until
 * the journeys its chooser names pass"). The app reads commit statuses on a
 * branch's head, and a failed one keeps the change from green
 * (docs/forge.md, "Batches of your own").
 *
 *   node scripts/journey-status.ts branch --base <change base>
 *
 * ci.yml's code checks: when `affected-journeys.ts --request` lists journeys
 * and no earlier version's proof still holds ("A later version keeps a run's
 * proof"), write `hold=<how many>` and `head=<version>` to the step's
 * outputs, for ci.yml's last job to post the status failed once the branch
 * check's other jobs passed, and the `files`, `platforms`, `mac-once` and
 * `base` of the journeys request ci.yml's `journeys` job makes beside the
 * branch check; post success when an earlier proof holds, and nothing when it
 * lists none.
 *
 *   node scripts/journey-status.ts covers --files "<named>" --platforms <p> --base <ref>
 *
 * journeys.yml's chooser: write `proves=true` to the step's outputs when the
 * request's Linux files hold every journey the change's chooser lists from
 * `base`, so the run's last job posts success once every journey job passed.
 */

export const STATUS = "Journeys the change requests";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

/** The journeys the chooser lists that a request's Linux files leave out. */
export function uncovered(listed: readonly string[], ran: readonly string[]): string[] {
  const covered = new Set(ran);
  return listed.filter((file) => !covered.has(file));
}

/**
 * Whether a proof at an earlier version holds now: the proved list holds every
 * journey listed now, and the files that differ from the proved version reach
 * none of the proved journeys (docs/testing.md, "What a task branch requests").
 */
export function proofHolds(listed: readonly string[], proved: readonly string[], reachedSince: readonly string[]): boolean {
  const since = new Set(reachedSince);
  return uncovered(listed, proved).length === 0 && !proved.some((file) => since.has(file));
}

function git(args: string[], cwd = ROOT, env?: NodeJS.ProcessEnv): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env, maxBuffer: 256 * 1024 * 1024 });
}

function requestList(base: string, head: string, tree = false): string[] {
  return [...requested(affected(base, head, { tree })).keys()].sort();
}

type Status = { context: string; state: string; description?: string | null; target_url?: string | null };
type Run = { id: number; head_sha: string; conclusion: string | null; html_url: string };

function api() {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) throw new Error("GITHUB_TOKEN and GITHUB_REPOSITORY name where the status goes");
  const url = `${process.env.GITHUB_API_URL ?? "https://api.github.com"}/repos/${repo}`;
  const call = async (method: string, path: string, body?: unknown): Promise<unknown> => {
    const request = () =>
      fetch(`${url}${path}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "x-github-api-version": "2022-11-28",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    // Every call reads or sets one status, so asking again changes nothing
    // twice. It asks again after a connection the server closed while the
    // proved version's chooser ran, and after a server error, which GitHub
    // answers on run lists several times a week, waiting 1, 4 and 9 seconds
    // as journeys.yml's github-script steps do.
    for (let attempt = 1; ; attempt++) {
      const response = await request().catch((error: unknown) => error);
      const failed = response instanceof Response ? response.status >= 500 : true;
      if (failed && attempt <= 3) {
        await new Promise((done) => setTimeout(done, attempt * attempt * 1000));
        continue;
      }
      if (!(response instanceof Response)) throw response;
      if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${await response.text()}`);
      return response.json() as Promise<unknown>;
    }
  };
  return {
    token,
    status: async (sha: string) => {
      const read = (await call("GET", `/commits/${sha}/status?per_page=100`)) as { statuses?: Status[] };
      return read.statuses?.find((status) => status.context === STATUS);
    },
    post: (sha: string, state: "success", description: string, target?: string) =>
      call("POST", `/statuses/${sha}`, {
        state,
        context: STATUS,
        // GitHub refuses a description past 140 characters.
        description: description.slice(0, 140),
        ...(target ? { target_url: target } : {}),
      }),
    // The plain list, filtered here: GitHub's search by result has answered no
    // run while the plain list held passing ones (INF-850).
    passingRequests: async (branch: string) => {
      const read = (await call(
        "GET",
        `/actions/workflows/journeys.yml/runs?branch=${encodeURIComponent(branch)}&event=workflow_dispatch&per_page=30`,
      )) as { workflow_runs?: Run[] };
      return (read.workflow_runs ?? []).filter((run) => run.conclusion === "success");
    },
  };
}

/**
 * The list `affected-journeys.ts --request` gave at the proved version, read
 * by that version's own chooser in a worktree of it, as journeys.yml read it.
 */
function listAt(version: string): string[] {
  // Its real path: the chooser runs only when its own path matches the one it was started by,
  // and a temporary folder can sit behind a link, as macOS's does.
  const dir = realpathSync(mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), "proved-")));
  git(["worktree", "add", "-q", "--detach", dir, version]);
  try {
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
    const out = execFileSync(
      process.execPath,
      [join(dir, "scripts/affected-journeys.ts"), "--request", "--base", "origin/main", "--head", "HEAD", "--json"],
      { cwd: dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    return Object.keys(JSON.parse(out) as Record<string, unknown>).sort();
  } finally {
    git(["worktree", "remove", "--force", dir]);
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Fetch a version the branch no longer holds, such as one from before a rebase; false when GitHub no longer serves it. */
function have(version: string, token: string): boolean {
  try {
    git(["cat-file", "-e", `${version}^{commit}`]);
    return true;
  } catch {
    const auth = Buffer.from(`x-access-token:${token}`).toString("base64");
    const server = process.env.GITHUB_SERVER_URL ?? "https://github.com";
    try {
      // The token rides this fetch alone, never the saved config, as the branch checkout's does.
      git(["fetch", "-q", "--no-tags", "origin", version], ROOT, {
        ...process.env,
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: `http.${server}/.extraheader`,
        GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${auth}`,
      });
      return true;
    } catch {
      return false;
    }
  }
}

async function branch(base: string): Promise<void> {
  const head = git(["rev-parse", "HEAD"]).trim();
  const listed = requestList(base, head);
  if (listed.length === 0) {
    console.log("The change's chooser lists no journey to request, so no status holds it.");
    return;
  }
  console.log(`The change's chooser lists ${listed.length} journeys to request:\n${listed.join("\n")}`);
  const github = api();
  // A request that finished before this step already proved this version.
  if ((await github.status(head))?.state === "success") {
    console.log(`"${STATUS}" already reads success on ${head}.`);
    return;
  }
  const branchName = process.env.GITHUB_REF_NAME ?? git(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  try {
    const kept = await keptProof(github, branchName, head, listed);
    if (kept) {
      console.log(`${kept.description} (${kept.link}).`);
      await github.post(head, "success", kept.description, kept.link);
      return;
    }
  } catch (error) {
    // An earlier proof that cannot be read is no proof: the change asks for its request again.
    console.log(`Could not read an earlier proof, so none holds: ${error instanceof Error ? error.message : String(error)}`);
  }
  // A covering request that passed while the earlier proof was weighed has
  // marked this version already, and holding it again would hide that.
  if ((await github.status(head))?.state === "success") {
    console.log(`"${STATUS}" turned success on ${head} meanwhile.`);
    return;
  }
  // ci.yml's last job posts the failure once every branch check job passed:
  // failed, not pending, so the check watch wakes a waiting crewmate (a
  // pending status holds the wake until its two-hour bound), and only then,
  // so the crewmate is woken once, when the request is due (INF-10364's
  // review, the captain's picks "Show the status red until the journeys
  // pass" and "Turn it red from a last job once checks pass").
  console.log(`No proof holds at ${head}: the branch check's last job holds it for ${listed.length} journeys once its other jobs pass.`);
  if (process.env.GITHUB_OUTPUT) {
    // The request ci.yml's `journeys` job makes beside the branch check: an
    // edited journey also runs on the Mac, every test once (docs/testing.md,
    // "What a task branch requests").
    const edited = git(["diff", "--name-only", `${base}...${head}`]).split("\n");
    const mac = listed.some((file) => edited.includes(file));
    // The request's chooser reads the list from this same base, so a branch
    // built on a batch's or practice version is proved by the journeys listed
    // here, never by every journey that version's other changes reach.
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `hold=${listed.length}\nhead=${head}\nfiles=${listed.join(" ")}\nplatforms=${mac ? "both" : "linux"}\nmac-once=${mac}\nbase=${base}\n`,
    );
  }
}

/**
 * The newest earlier proof on the branch, when it still holds at `head`
 * ("A later version keeps a run's proof"); an older proved version differs
 * from this one by more, so only the newest is weighed.
 */
async function keptProof(
  github: ReturnType<typeof api>,
  branchName: string,
  head: string,
  listed: readonly string[],
): Promise<{ description: string; link: string } | undefined> {
  for (const run of await github.passingRequests(branchName)) {
    if (run.head_sha === head) continue;
    const proof = await github.status(run.head_sha);
    if (proof?.state !== "success") continue;
    if (!have(run.head_sha, github.token)) {
      console.log(`The proved version ${run.head_sha} can no longer be fetched, so its proof cannot be read.`);
      return undefined;
    }
    const proved = listAt(run.head_sha);
    // The files that differ from the proved version, read tree to tree, so a
    // rebase brings in only main's newer files, never the change's own edits again.
    const since = requestList(run.head_sha, head, true);
    if (proofHolds(listed, proved, since))
      return {
        description: `${listed.length} journeys proved at ${run.head_sha.slice(0, 7)}; later files reach none of them`,
        link: proof.target_url ?? run.html_url,
      };
    console.log(
      `The proof at ${run.head_sha} does not hold: it proved ${proved.length} journeys, ${uncovered(listed, proved).length} listed now are not among them, and the files since reach ${since.filter((file) => proved.includes(file)).length} of them.`,
    );
    return undefined;
  }
  return undefined;
}

function covers(files: string, platforms: string, base: string): void {
  const listed = requestList(base, "HEAD");
  // A request naming only the Mac runs no journey on Linux, so it covers none.
  const ran = platforms === "mac" ? [] : [...named(files).keys()];
  const missing = uncovered(listed, ran);
  const proves = listed.length > 0 && missing.length === 0;
  if (listed.length === 0) console.log("The change's chooser lists no journey, so this run marks nothing.");
  else if (proves) console.log(`This request holds all ${listed.length} journeys the change's chooser lists.`);
  else console.log(`This request leaves out ${missing.length} of the ${listed.length} journeys the change's chooser lists:\n${missing.join("\n")}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `proves=${proves}\njourneys=${listed.length}\n`);
}

async function main(): Promise<void> {
  const [mode, ...args] = process.argv.slice(2);
  const value = (flag: string) => {
    const at = args.indexOf(flag);
    const found = at >= 0 ? args[at + 1] : undefined;
    if (found === undefined) throw new Error(`${mode} needs ${flag}`);
    return found;
  };
  if (mode === "branch") await branch(value("--base"));
  else if (mode === "covers") covers(value("--files"), value("--platforms"), value("--base"));
  else throw new Error("Name a mode: branch --base <ref>, or covers --files <named> --platforms <p> --base <ref>");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
