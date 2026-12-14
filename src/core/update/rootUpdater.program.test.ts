import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderUpdater } from "../../../packaging/linux/render-updater.mjs";
import { PACKAGE_ENDINGS } from "../../../scripts/linux-recipes";
import { waitCap } from "../../../tests/helpers/budgets";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { rootInstallScript } from "./rootInstall";

// INF-12012 (INF-12006's approved allowed-once route, part C): the program a
// person lets run as root with no password trusts nothing their account can
// choose (docs/linux-packages.md, "Updates with no password"). Two rules,
// checked on the program as the package renders it, through
// tests/fixtures/updater-harness.py, which stands in only its network, root
// install, chip and kind file:
//
// 1. It installs only the version it was given, newer than the installed
//    one, and only the package that version's release published for this
//    computer, with bytes matching the SHA-256 published beside it.
// 2. No argument or environment value changes where it downloads from.

// Integration budget (docs/test-cohorts.md): each describe runs the program in Python.
const BUDGET_MS = 10_000;
vi.setConfig({ testTimeout: BUDGET_MS });

const ROOT = join(__dirname, "../../..");
const BASE: string = JSON.parse(
  readFileSync(join(ROOT, "packaging/release-source.json"), "utf8"),
).downloadBase;

/** The program as the package build renders it, for one installed version. */
function rendered(version: string): string {
  const path = join(scratchDir("inf-updater-program-"), "infinitary-update");
  writeFileSync(
    path,
    renderUpdater(readFileSync(join(ROOT, "packaging/linux/updater/infinitary-update"), "utf8"), {
      version,
      downloadBase: BASE,
      installScript: rootInstallScript({ work: false }),
    }),
  );
  return path;
}

type Case = {
  argv: string[];
  env: Record<string, string>;
  machine: string;
  kind: string;
  served: string;
  /** What each `.sha256` address answers: its text, or an HTTP status (0: timed out); any other answers 404. */
  sidecars?: Record<string, string | number>;
};
type Answer = {
  code: number;
  out: string;
  opened: string[];
  proxies: Record<string, string>[];
  installs: { sha256: string; said: string; kind: string }[];
};

// spawnSync holds the event loop, so the test's own limit cannot end a
// harness that hangs: the spawn carries the wall cap a test's budget gets
// (docs/test-cohorts.md, "Budgets").
const HARNESS_MS = waitCap(BUDGET_MS);

function runCases(program: string, cases: Case[]): Answer[] {
  const ran = spawnSync(
    "python3",
    ["-I", "-B", join(ROOT, "tests/fixtures/updater-harness.py"), program, scratchDir("inf-up-")],
    {
      input: JSON.stringify(cases),
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      timeout: HARNESS_MS,
      killSignal: "SIGKILL",
    },
  );
  if (ran.error) throw new Error(`the harness did not finish: ${ran.error.message}`);
  if (ran.status !== 0)
    throw new Error(`the harness stopped (${ran.signal ?? ran.status}): ${ran.stderr}`);
  return JSON.parse(ran.stdout);
}

const hex = (text: string) => Buffer.from(text).toString("hex");
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const PACKAGE = "the published package's bytes";
const TAMPERED = "some other package's bytes";

/**
 * Published versions with their relation to each installed version, typed
 * from the version order docs/alpha.md gives (X.Y.Z-alpha.N comes before
 * X.Y.Z; numbers compare as numbers), never worked out by the program.
 * `stable` says whether the stable channel carries it; `null` names one no
 * channel carries.
 */
const INSTALLED = ["0.8.20", "0.8.20-alpha.3"] as const;
const PUBLISHED: { version: string; stable: boolean | null; newer: [boolean, boolean] }[] = [
  { version: "0.8.19", stable: true, newer: [false, false] },
  { version: "0.8.20", stable: true, newer: [false, true] },
  { version: "0.8.21", stable: true, newer: [true, true] },
  { version: "0.9.0", stable: true, newer: [true, true] },
  { version: "1.0.0", stable: true, newer: [true, true] },
  { version: "0.8.100", stable: true, newer: [true, true] },
  { version: "0.8.3", stable: true, newer: [false, false] },
  { version: "0.8.20-alpha.2", stable: false, newer: [false, false] },
  { version: "0.8.20-alpha.3", stable: false, newer: [false, false] },
  { version: "0.8.20-alpha.4", stable: false, newer: [false, true] },
  { version: "0.8.20-alpha.10", stable: false, newer: [false, true] },
  { version: "0.8.21-alpha.0", stable: false, newer: [true, true] },
  { version: "0.8.10-alpha.30", stable: false, newer: [false, false] },
  { version: "0.8.20.1", stable: null, newer: [false, false] },
  { version: "v0.8.21", stable: null, newer: [false, false] },
  { version: "0.8.021", stable: null, newer: [false, false] },
  { version: "0.8.21-beta.1", stable: null, newer: [false, false] },
  { version: "0.8.21-alpha.01", stable: null, newer: [false, false] },
];

/** A release's own package for one chip and kind, as scripts/linux-recipes.ts names it. */
const fileOf = (version: string, chip: "x64" | "arm64" = "x64", kind: "deb" | "rpm" = "deb") =>
  `infinitary-${version}-linux${PACKAGE_ENDINGS[chip][kind]}`;
const releaseOf = (version: string, chip: "x64" | "arm64" = "x64", kind: "deb" | "rpm" = "deb") =>
  `${BASE}releases/v${version}/${fileOf(version, chip, kind)}`;
/** The checksum file the release publishes beside a file (scripts/release-storage.mjs). */
const sidecarOf = (sha256: string, name: string) => `${sha256}  ${name}\n`;

/**
 * What a version's `.sha256` address may answer, and what the updater then
 * does, typed from docs/linux-packages.md, "Updates with no password": only
 * the release's own line, for that file, names bytes to install; a missing
 * file or a line the release did not write is no package (6); any other
 * failure is a source that could not be read (5).
 */
const SIDECARS: {
  name: string;
  answer: ((version: string) => string | number) | null;
  installs: string | null;
  code: number;
}[] = [
  { name: "none published", answer: null, installs: null, code: 6 },
  {
    name: "published",
    answer: (v) => sidecarOf(sha(PACKAGE), fileOf(v)),
    installs: PACKAGE,
    code: 0,
  },
  {
    name: "another file's bytes",
    answer: (v) => sidecarOf(sha(TAMPERED), fileOf(v)),
    installs: TAMPERED,
    code: 0,
  },
  {
    name: "names another file",
    answer: () => sidecarOf(sha(PACKAGE), "infinitary.deb"),
    installs: null,
    code: 6,
  },
  {
    name: "upper case",
    answer: (v) => sidecarOf(sha(PACKAGE).toUpperCase(), fileOf(v)),
    installs: null,
    code: 6,
  },
  {
    name: "cut short",
    answer: (v) => sidecarOf(sha(PACKAGE).slice(0, 63), fileOf(v)),
    installs: null,
    code: 6,
  },
  // Review of INF-12012 (F10): a read that fails is not a release that publishes nothing.
  { name: "server error", answer: () => 500, installs: null, code: 5 },
  { name: "timed out", answer: () => 0, installs: null, code: 5 },
];

describe("the package's own updater, as the package renders it", () => {
  // Bounded check: every installed version × version given × channel ×
  // checksum file × served bytes below, on a deb, 1,152 cases.
  it("installs only the version given, newer than its own, from its own release, matching the SHA-256 published beside it", () => {
    let installed = 0;
    for (const [at, own] of INSTALLED.entries()) {
      const program = rendered(own);
      const cases: Case[] = [];
      const expected: { code: number; opened: string[]; installs: string | null }[] = [];
      for (const published of PUBLISHED)
        for (const channel of ["stable", "alpha"] as const)
          for (const sidecar of SIDECARS)
            for (const served of [PACKAGE, TAMPERED]) {
              const given = published.version;
              cases.push({
                argv: ["infinitary-update", channel, given],
                env: {},
                machine: "x86_64",
                kind: "deb",
                served: hex(served),
                ...(sidecar.answer
                  ? { sidecars: { [`${releaseOf(given)}.sha256`]: sidecar.answer(given) } }
                  : {}),
              });
              const carried =
                published.stable === true || (published.stable === false && channel === "alpha");
              if (!carried) expected.push({ code: 2, opened: [], installs: null });
              else if (!published.newer[at]) expected.push({ code: 3, opened: [], installs: null });
              else if (sidecar.installs === null)
                expected.push({
                  code: sidecar.code,
                  opened: [`${releaseOf(given)}.sha256`],
                  installs: null,
                });
              else
                expected.push({
                  code: sidecar.installs === served ? 0 : 65,
                  opened: [`${releaseOf(given)}.sha256`, releaseOf(given)],
                  installs: sidecar.installs === served ? given : null,
                });
            }
      const answers = runCases(program, cases);
      for (const [index, answer] of answers.entries()) {
        const want = expected[index] as (typeof expected)[number];
        const described = JSON.stringify({ own, case: cases[index], answer });
        expect(answer.code, described).toBe(want.code);
        expect(answer.opened, described).toEqual(want.opened);
        if (want.installs === null) {
          expect(answer.installs, described).toEqual([]);
        } else {
          installed++;
          const bytes = sha(Buffer.from((cases[index] as Case).served, "hex").toString());
          expect(answer.installs, described).toEqual([{ sha256: bytes, said: bytes, kind: "deb" }]);
          expect(answer.out, described).toContain(`infinitary:installed=${want.installs}\n`);
        }
      }
    }
    // Counted from PUBLISHED, each with its two matching checksum files: from 0.8.20,
    // stable takes 4 and alpha 5; from 0.8.20-alpha.3, stable takes 5 and alpha 8.
    expect(installed).toBe(2 * (4 + 5) + 2 * (5 + 8));
  });

  it("installs only the package its release published for this computer's chip and this package's kind", () => {
    const program = rendered("0.8.20");
    const sidecars: Record<string, string> = {};
    for (const chip of ["x64", "arm64"] as const)
      for (const kind of ["deb", "rpm"] as const)
        sidecars[`${releaseOf("0.8.21", chip, kind)}.sha256`] = sidecarOf(
          sha(PACKAGE),
          fileOf("0.8.21", chip, kind),
        );
    const run = (machine: string, kind: string): Case => ({
      argv: ["infinitary-update", "stable", "0.8.21"],
      env: {},
      machine,
      kind,
      served: hex(PACKAGE),
      sidecars,
    });
    const answers = runCases(program, [
      run("x86_64", "deb"),
      run("x86_64", "rpm"),
      run("aarch64", "deb"),
      run("aarch64", "rpm"),
      run("riscv64", "deb"),
      run("x86_64", "appimage"),
      run("x86_64", ""),
    ]);
    expect(answers.map((answer) => answer.opened.at(-1) ?? null)).toEqual([
      releaseOf("0.8.21", "x64", "deb"),
      releaseOf("0.8.21", "x64", "rpm"),
      releaseOf("0.8.21", "arm64", "deb"),
      releaseOf("0.8.21", "arm64", "rpm"),
      null,
      null,
      null,
    ]);
    expect(answers.map((answer) => answer.installs.map((install) => install.kind))).toEqual([
      ["deb"],
      ["rpm"],
      ["deb"],
      ["rpm"],
      [],
      [],
      [],
    ]);
  });
});

/** A small seeded generator (mulberry32), so every run tries the same cases. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)] as T;
  return { next, pick };
}

/** Words an account could pass, and names and values it could set, aimed at another source. */
const ELSEWHERE = [
  "https://elsewhere.invalid/",
  "https://elsewhere.invalid/releases/v0.8.21/infinitary-0.8.21-linux-amd64.deb",
  "http://127.0.0.1:8080",
  "file:///tmp/infinitary.deb",
];
const CHANNELS = ["stable", "alpha"] as const;
const FLAGS = ["--base", "--source", "--url", "-b"];
const WORDS = [
  "stable",
  "alpha",
  "beta",
  "Stable",
  "--base",
  "--source",
  "",
  "stable ",
  "check",
  "0.8.21",
  "0.8.21 ",
  ...ELSEWHERE,
];
const NAMES = [
  "http_proxy",
  "https_proxy",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "no_proxy",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "DOWNLOAD_BASE",
  "INFINITARY_DOWNLOAD_BASE",
  "INFINITARY_UPDATE_BASE",
  "INFINITARY_BUILDS_URL",
  "BUILDS_URL",
  "HOME",
  "PATH",
  "TMPDIR",
];
const VALUES = [...ELSEWHERE, "/tmp/elsewhere", "1", ""];

/** Published versions newer than 0.8.20, and words shaped like a version aimed elsewhere. */
const VERSIONS = ["0.8.21", "0.9.0", "1.0.0", "0.8.21-alpha.0"];
const AIMED = [
  "0.8.21/../../v0.0.1",
  "0.8.21/../0.0.1",
  "../0.8.21",
  "0.8.21?from=x",
  "0.8.21#x",
  "0.8.21%2F..%2Fv0.0.1",
  "0.8.21\n",
  "0.8.21/",
  " 0.8.21",
  "0.8.21-alpha.1/../../x",
  "0.8.21@elsewhere.invalid",
  "https://elsewhere.invalid/0.8.21",
  "0.8.21\u0000",
  "v0.8.21",
];

describe("where the package's own updater downloads from", () => {
  // Property test: no proof tool reads the program's Python, and the
  // arguments and environment have no small bound; 1,000 seeded cases.
  it("is the given version's own release folder at the built-in source, whatever the arguments and environment", () => {
    const program = rendered("0.8.20");
    const sidecars = Object.fromEntries(
      VERSIONS.map((v) => [`${releaseOf(v)}.sha256`, sidecarOf(sha(PACKAGE), fileOf(v))]),
    );
    const random = generator(12012);
    const cases: Case[] = [];
    for (let index = 0; index < 1000; index++) {
      const argv = ["infinitary-update"];
      // Over half pass one allowed channel and a version, half of those a
      // published one, so the environment meets a run that downloads; a
      // quarter follow them with a flag naming another source; the rest are
      // any words.
      const shape = random.next();
      const version = () => (random.next() < 0.5 ? random.pick(VERSIONS) : random.pick(AIMED));
      if (shape < 0.55) argv.push(random.pick(CHANNELS), version());
      else if (shape < 0.8)
        argv.push(random.pick(CHANNELS), version(), random.pick(FLAGS), random.pick(ELSEWHERE));
      else
        for (let count = Math.floor(random.next() * 4); count > 0; count--)
          argv.push(random.pick(WORDS));
      const env: Record<string, string> = {};
      for (let count = 1 + Math.floor(random.next() * 6); count > 0; count--)
        env[random.pick(NAMES)] = random.pick(VALUES);
      cases.push({ argv, env, machine: "x86_64", kind: "deb", served: hex(PACKAGE), sidecars });
    }
    const answers = runCases(program, cases);
    let downloaded = 0;
    for (const [index, answer] of answers.entries()) {
      const { argv, env } = cases[index] as Case;
      const described = JSON.stringify({ argv, env, answer });
      if (argv.length === 2 && argv[1] === "check") {
        expect(answer.code, described).toBe(0);
        expect(answer.opened, described).toEqual([]);
        continue;
      }
      const given = argv[2] ?? "";
      // The stable channel carries no alpha version (docs/alpha.md).
      const installs =
        argv.length === 3 &&
        (argv[1] === "alpha" || (argv[1] === "stable" && !given.includes("-alpha"))) &&
        VERSIONS.includes(given);
      if (!installs) {
        expect(answer.code, described).toBe(2);
        expect(answer.opened, described).toEqual([]);
        continue;
      }
      downloaded++;
      expect(answer.opened, described).toEqual([`${releaseOf(given)}.sha256`, releaseOf(given)]);
      // Every connection it made named no proxy, whatever the environment named.
      expect(answer.proxies, described).toEqual([{}, {}]);
      expect(answer.installs, described).toEqual([
        { sha256: sha(PACKAGE), said: sha(PACKAGE), kind: "deb" },
      ]);
    }
    expect(downloaded).toBeGreaterThan(150);
  });
});
