import { type ChildProcess, execFile, spawn } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";

/**
 * A cleanup look tells programs apart, and finds which task each belongs to,
 * without printing any program's arguments or environment (the outside
 * request in issue #339: a computer cleanup look on a Mac put credential-like
 * process data into its session's tool output, which nothing prunes). Every
 * process read the two served cleanup skills name runs here against real
 * programs that carry generated tokens in the name they give themselves, in
 * an argument and in their environment. No part of any token may reach a
 * read's output, while the reads still give each program its short name,
 * start time and own working folder: all the programs run the same
 * executable, so those are what tell them apart.
 */

const SKILLS = ["computer-cleanup", "disk-cleanup"].map((name) =>
  join(__dirname, "../../../resources/runbooks/computer-cleanup/skills", name, "SKILL.md"),
);

/** The programs a look reads other programs with; a code span starting with one is a read the look runs. */
const PROCESS_READERS = new Set(["ps", "pgrep", "lsof", "readlink", "cat", "vmmap", "footprint"]);

/** Programs planted per run, each carrying three tokens. */
const PROGRAMS = 6;
const SEED = 0x2026_1206;
/** The shortest piece of a token whose appearance counts as printing it, so a cut-off column still counts. */
const LEAK_WINDOW = 8;

/**
 * The planted programs' executable's file name: a Mac's short name for them,
 * and the end of the program file a look reads on Linux, where the short name
 * is the program's main thread's, which Node names MainThread.
 */
const SHORT_NAME = basename(process.execPath).slice(0, 15);
/** `ps -o lstart` with LC_ALL=C, such as "Sun Dec  6 14:31:38 2026", in the computer's own time zone. */
const START_STAMP = /[A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d \d{4}/;

type Read = { span: string; program: string; args: string[]; env: Record<string, string> };

function namedReads(): Read[] {
  const reads: Read[] = [];
  for (const file of SKILLS)
    for (const [, span = ""] of readFileSync(file, "utf8").matchAll(/`([^`\n]+)`/g)) {
      const words = span.trim().split(/\s+/);
      const env: Record<string, string> = {};
      while (/^[A-Z_]+=\S*$/.test(words[0] ?? "")) {
        const [name = "", value = ""] = (words.shift() ?? "").split("=");
        env[name] = value;
      }
      const [program, ...args] = words;
      if (program && PROCESS_READERS.has(program)) reads.push({ span, program, args, env });
    }
  return reads;
}

/** A small deterministic generator (mulberry32): the same seed plants the same tokens. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const URL_SAFE = `${ALNUM}-_`;

function generator(seed: number) {
  const random = mulberry32(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  const chars = (alphabet: string, length: number) =>
    Array.from({ length }, () => pick([...alphabet])).join("");
  // The shapes a key takes where people keep one: a provider's token, a
  // password with spaces, quotes, equals signs and letters outside ASCII,
  // and a value long enough to pass any column's width.
  const token = () =>
    pick([
      () => `ghp_${chars(ALNUM, 36)}`,
      () => `sk-ant-api03-${chars(URL_SAFE, 48)}`,
      () => `AKIA${chars(UPPER, 16)}`,
      () => `xoxb-${chars("0123456789", 12)}-${chars(ALNUM, 24)}`,
      () => `eyJhbGciOiJIUzI1NiJ9.${chars(URL_SAFE, 40)}.${chars(URL_SAFE, 43)}`,
      () => `${chars(ALNUM, 9)} ${chars(ALNUM, 9)}="${chars(ALNUM, 9)}=ñü${chars(ALNUM, 9)}"`,
      () => chars(ALNUM, 300),
    ])();
  return { pick, chars, token };
}

type Held = "name" | "argument" | "environment";

type Planted = {
  child: ChildProcess;
  pid: number;
  folder: string;
  tokens: { held: Held; token: string }[];
  spawnedMs: number;
  readyMs: number;
};

/** A program started the way a task's tool starts one, holding its keys in its name, its arguments and its environment. */
async function plant(root: string, random: ReturnType<typeof generator>): Promise<Planted> {
  const [inName, inArgument, inEnvironment] = [random.token(), random.token(), random.token()];
  const folder = join(root, "tasks", random.chars(ALNUM, 8), "temp");
  mkdirSync(folder, { recursive: true });
  const name = random.pick([
    inName,
    `${SHORT_NAME} --api-key=${inName}`,
    `${inName} ${SHORT_NAME}`,
  ]);
  const argument = random.pick([
    [`--api-key=${inArgument}`],
    ["--token", inArgument],
    [`https://builder:${inArgument}@example.invalid/project.git`],
  ]);
  const variable = random.pick([
    "GITHUB_TOKEN",
    "ANTHROPIC_API_KEY",
    "AWS_SECRET_ACCESS_KEY",
    "NPM_TOKEN",
    "DATABASE_URL",
  ]);
  const spawnedMs = Date.now();
  const child = spawn(
    process.execPath,
    ["-e", 'process.stdout.write("ready\\n"); setInterval(() => {}, 1 << 30);', "--", ...argument],
    {
      argv0: name,
      cwd: folder,
      env: hostEnv({ [variable]: inEnvironment }),
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`A planted program ended early (${code}).`)));
    child.stdout?.once("data", () => resolve());
  });
  return {
    child,
    pid: child.pid ?? 0,
    folder: realpathSync(folder),
    tokens: [
      { held: "name", token: inName },
      { held: "argument", token: inArgument },
      { held: "environment", token: inEnvironment },
    ],
    spawnedMs,
    readyMs: Date.now(),
  };
}

type Output = { span: string; pid?: number; text: string };

/** Runs one read as a look's shell would; a program this computer lacks reads nothing. */
function run(read: Read, pid?: number): Promise<Output | undefined> {
  const args = read.args.map((arg) => arg.replaceAll("<pid>", String(pid)));
  return new Promise((resolve) =>
    execFile(
      read.program,
      args,
      { env: hostEnv(read.env), encoding: "utf8", timeout: 10_000, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") resolve(undefined);
        else
          resolve({
            span: read.span,
            ...(pid === undefined ? {} : { pid }),
            text: stdout + stderr,
          });
      },
    ),
  );
}

/** Every piece of every token, to the place its program held it. */
function pieces(tokens: readonly { held: Held; token: string }[]): Map<string, Held> {
  const all = new Map<string, Held>();
  for (const { held, token } of tokens)
    for (let at = 0; at + LEAK_WINDOW <= token.length; at += 1)
      all.set(token.slice(at, at + LEAK_WINDOW), held);
  return all;
}

/** The places whose tokens a read's output shows a piece of, with the first piece of each. */
function leaked(text: string, secret: ReadonlyMap<string, Held>): Map<Held, string> {
  const found = new Map<Held, string>();
  for (let at = 0; at + LEAK_WINDOW <= text.length; at += 1) {
    const piece = text.slice(at, at + LEAK_WINDOW);
    const held = secret.get(piece);
    if (held && !found.has(held)) found.set(held, piece);
  }
  return found;
}

describe("the cleanup looks' process reads", () => {
  const planted: Planted[] = [];
  const outputs: Output[] = [];

  beforeAll(async () => {
    const root = scratchDir("infinitary-cleanup-reads-");
    const random = generator(SEED);
    for (let at = 0; at < PROGRAMS; at += 1) planted.push(await plant(root, random));
    const reads = namedReads();
    const ran = await Promise.all(
      reads.flatMap((read) =>
        read.args.some((arg) => arg.includes("<pid>"))
          ? planted.map((program) => run(read, program.pid))
          : [run(read)],
      ),
    );
    outputs.push(...ran.filter((output): output is Output => output !== undefined));
  }, 10_000);

  afterAll(() => {
    for (const program of planted) program.child.kill("SIGKILL");
  });

  it("print no part of any program's name, arguments or environment", () => {
    const secret = pieces(planted.flatMap((program) => program.tokens));
    const leaks = outputs.flatMap((output) =>
      [...leaked(output.text, secret)].map(
        ([held, piece]) => `${output.span} printed "${piece}" from a token in a program's ${held}`,
      ),
    );
    expect(leaks).toEqual([]);
  });

  it("list every planted program by its number, parent and start time", () => {
    const tables = outputs.filter((output) => output.pid === undefined);
    expect(tables.length).toBeGreaterThan(0);
    for (const table of tables)
      for (const program of planted)
        expect(
          table.text
            .split("\n")
            .some(
              (line) =>
                new RegExp(`\\b${program.pid}\\b`).test(line) &&
                new RegExp(`\\b${process.pid}\\b`).test(line) &&
                START_STAMP.test(line),
            ),
          `${table.span} lists ${program.pid} under ${process.pid} with its start time`,
        ).toBe(true);
  });

  it("give each program its own start time, short name and working folder", () => {
    for (const program of planted) {
      const own = outputs
        .filter((output) => output.pid === program.pid)
        .map((output) => output.text)
        .join("\n");
      expect(own).toContain(SHORT_NAME);
      expect(own).toContain(program.folder);
      for (const other of planted) if (other !== program) expect(own).not.toContain(other.folder);
      const stamp = START_STAMP.exec(own)?.[0];
      expect(stamp, `a start time for ${program.pid}`).toBeDefined();
      // The stamp counts whole seconds, and Linux places it after a boot time it
      // also counts in whole seconds, so it can read up to two seconds early.
      const startedMs = Date.parse(stamp ?? "");
      expect(startedMs).toBeGreaterThanOrEqual(program.spawnedMs - 3000);
      expect(startedMs).toBeLessThanOrEqual(program.readyMs + 1000);
    }
  });
});
