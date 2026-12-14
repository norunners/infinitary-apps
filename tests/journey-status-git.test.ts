import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STATUS } from "../scripts/journey-status.ts";
import { root } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

// INF-10364's review (finding f2, settled by docs/testing.md's "That holds
// across a repair and across bringing the branch up to date"): a proof at an
// earlier version survives a rebase onto main commits that reach none of the
// proved journeys, and is dropped by one that reaches a proved journey.

vi.setConfig({ testTimeout: 60_000 });

const SCRIPTS = [
  "affected-journeys.ts",
  "journey-status.ts",
  "screen-journeys.ts",
  "window-messages.ts",
];
const JOURNEY = "tests/e2e/meter-reading.spec.ts";

type Posted = { sha: string; state: string; description: string; target_url?: string };

/**
 * A GitHub that holds one passing journeys.yml request at `proved`, whose
 * status reads success, or no request when there is no proved version.
 */
function github(proved?: string) {
  const posted: Posted[] = [];
  const server: Server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      const url = request.url ?? "";
      let answer: unknown = {};
      if (request.method === "POST")
        posted.push({ sha: url.split("/").pop() ?? "", ...JSON.parse(body) });
      else if (url.includes("/actions/workflows/journeys.yml/runs"))
        answer = {
          workflow_runs: proved
            ? [
                {
                  id: 7,
                  head_sha: proved,
                  conclusion: "success",
                  html_url: "https://github.test/runs/7",
                },
              ]
            : [],
        };
      else if (url.startsWith(`/repos/meter/app/commits/${proved}/status`))
        answer = {
          statuses: [
            { context: STATUS, state: "success", target_url: "https://github.test/runs/7" },
          ],
        };
      else answer = { statuses: [] };
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(answer));
    });
  });
  return { server, posted };
}

let open: Server | undefined;
afterEach(() => {
  open?.close();
  open = undefined;
});

/** A project with one journey reading one product module, its main and a branch that edits the journey. */
function project() {
  const dir = scratchDir("journey-status-");
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@test",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@test",
      },
    }).trim();
  const write = (files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    git("add", "-A");
    git("commit", "-q", "-m", Object.keys(files).join(" "));
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  for (const script of SCRIPTS) {
    mkdirSync(join(dir, "scripts"), { recursive: true });
    copyFileSync(join(root, "scripts", script), join(dir, "scripts", script));
  }
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
  write({
    ".gitignore": "node_modules\n",
    "src/meter.ts": "export function reading(): number {\n  return 1;\n}\n",
    "docs/meter.md": "# Meter\n",
    [JOURNEY]: 'import { reading } from "../../src/meter";\n\ntest("reads", () => reading());\n',
  });
  git("checkout", "-q", "-b", "inf/meter");
  const proved = write({
    [JOURNEY]:
      'import { reading } from "../../src/meter";\n\ntest("reads the meter", () => reading());\n',
  });
  git("checkout", "-q", "main");
  return { dir, git, write, proved };
}

/**
 * Run `scripts/journey-status.ts` with `args` at the project's checked-out
 * version, as a workflow step does, against a GitHub that holds a passing
 * request at `proved`, if any.
 */
async function step(at: ReturnType<typeof project>, args: string[], proved?: string) {
  const { server, posted } = github(proved);
  open = server;
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as AddressInfo).port;
  const outputs = join(scratchDir("journey-status-outputs-"), "outputs");
  writeFileSync(outputs, "");
  const code = await new Promise<number | null>((done) => {
    const child = spawn(process.execPath, ["scripts/journey-status.ts", ...args], {
      cwd: at.dir,
      stdio: "ignore",
      env: {
        ...process.env,
        GITHUB_TOKEN: "token",
        GITHUB_REPOSITORY: "meter/app",
        GITHUB_API_URL: `http://127.0.0.1:${port}`,
        GITHUB_REF_NAME: at.git("rev-parse", "--abbrev-ref", "HEAD"),
        GITHUB_OUTPUT: outputs,
      },
    });
    child.on("exit", done);
  });
  open.close();
  open = undefined;
  return { code, posted, outputs: readFileSync(outputs, "utf8") };
}

/** Rebase the branch onto main, then run the code checks' step on it as ci.yml does. */
async function stepAfterRebase(at: ReturnType<typeof project>) {
  at.git("update-ref", "refs/remotes/origin/main", "main");
  at.git("checkout", "-q", "inf/meter");
  at.git("rebase", "-q", "main");
  const head = at.git("rev-parse", "HEAD");
  const ran = await step(
    at,
    ["branch", "--base", at.git("merge-base", "origin/main", "HEAD")],
    at.proved,
  );
  return { head, ...ran };
}

describe("an earlier journey proof across a rebase (scripts/journey-status.ts)", () => {
  it("keeps the proof after a rebase onto a main change that reaches no proved journey", async () => {
    const at = project();
    at.write({ "docs/meter.md": "# Meter\n\nHow to read it.\n" });
    const { head, code, posted, outputs } = await stepAfterRebase(at);
    expect(code).toBe(0);
    expect(head).not.toBe(at.proved);
    expect(outputs).toBe("");
    expect(posted).toEqual([
      {
        sha: head,
        state: "success",
        context: STATUS,
        description: `1 journeys proved at ${at.proved.slice(0, 7)}; later files reach none of them`,
        target_url: "https://github.test/runs/7",
      },
    ]);
  });

  it("drops the proof after a rebase onto a main change that reaches the proved journey", async () => {
    const at = project();
    at.write({ "src/meter.ts": "export function reading(): number {\n  return 2;\n}\n" });
    const { head, code, posted, outputs } = await stepAfterRebase(at);
    expect(code).toBe(0);
    // ci.yml's last job posts the failure from the first two once the other jobs pass,
    // and its `journeys` job requests the rest beside the branch check; the branch edits
    // the journey, so the request adds the Mac's every-test round.
    expect(posted).toEqual([]);
    const base = at.git("merge-base", "main", head);
    expect(outputs).toBe(
      `hold=1\nhead=${head}\nfiles=${JOURNEY}\nplatforms=both\nmac-once=true\nbase=${base}\n`,
    );
  });
});

// INF-11579: a branch built on another change's approved version, a practice
// or batch version its own check measures it from ("Checked on its own" in
// docs/testing.md, "A pushed branch"), was held red after the journeys its
// branch check requested passed, because journeys.yml's chooser read the list
// from main, where the version's other changes reach more journeys.
describe("a branch built on a practice version (scripts/journey-status.ts)", () => {
  const DIAL = "tests/e2e/dial-reading.spec.ts";

  it("proves the change by the journeys its branch check listed from that version", async () => {
    const at = project();
    at.write({
      "src/dial.ts": "export function turn(): number {\n  return 1;\n}\n",
      [DIAL]: 'import { turn } from "../../src/dial";\n\ntest("turns", () => turn());\n',
    });
    at.git("update-ref", "refs/remotes/origin/main", "main");
    // Another change's approved version, carried by the practice version the
    // branch is built on, reaches the dial journey.
    at.git("checkout", "-q", "-b", "inf/dial");
    const practice = at.write({
      "src/dial.ts": "export function turn(): number {\n  return 2;\n}\n",
    });
    at.git("checkout", "-q", "-b", "inf/meter-on-dial");
    at.write({ "src/meter.ts": "export function reading(): number {\n  return 3;\n}\n" });

    // ci.yml's code checks, with the base its change-base step found.
    const hold = await step(at, ["branch", "--base", practice]);
    expect(hold.code).toBe(0);
    const outputs = Object.fromEntries(
      hold.outputs
        .trim()
        .split("\n")
        .map((line) => line.split(/=(.*)/s).slice(0, 2)),
    );
    expect(outputs).toMatchObject({ hold: "1", files: JOURNEY, base: practice });

    // journeys.yml's chooser in the request ci.yml's `journeys` job makes with those outputs.
    const covers = await step(at, [
      "covers",
      "--files",
      outputs.files ?? "",
      "--platforms",
      outputs.platforms ?? "",
      "--base",
      outputs.base ?? "",
    ]);
    expect(covers.code).toBe(0);
    expect(covers.outputs).toBe("proves=true\njourneys=1\n");
  });
});
