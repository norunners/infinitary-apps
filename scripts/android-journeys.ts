/**
 * Runs the Android emulator journeys one class at a time on the connected device, each against its own disposable
 * test home (docs/testing.md, "The Android check on request"). A journey's join link works once and the cards a
 * control raises stay, so a class that shared a home with another would read the other's leftovers.
 *
 *   node scripts/android-journeys.ts <class>[,<class>...]
 *
 * For each class: start `scripts/phone-test-home.ts`, ask it for a join link, `adb reverse` the link's port, the
 * control's port and its stand-in push relay's port so the emulator reaches them at 127.0.0.1, uninstall the app so no
 * earlier join survives, run the class through Gradle with `joinLink` and `control` as instrumentation arguments, and
 * stop the home. A part that joins a second computer (`secondHome` in scripts/android-test-plan.ts) has the test home
 * start it first, so its link's and control's ports are forwarded too; the journey's own `second-home` then answers
 * with that same computer. A part that starts a computer that keeps a copy (`standby`) learns its port only once the
 * journey starts it, so while that class runs the runner reads `standby-state` each second and forwards each port it
 * lists. The last lines name each class's milliseconds, the recorded times `scripts/android-part-times.json` keeps.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ANDROID_PARTS, type AndroidPartRow } from "./android-test-plan.ts";

const REPO = resolve(import.meta.dirname, "..");
const PACKAGE = "com.getinfinitary.app";

/**
 * The ports an `infinitary://join` link and a control address name, which the emulator must reach at 127.0.0.1: the
 * link's own address and each `also` address, and the control's.
 */
export function portsOf(link: string, control: string): number[] {
  const query = new URL(link).searchParams;
  const named = [...(query.get("at") ?? "").split(","), ...(query.get("also") ?? "").split(",")].filter(Boolean);
  const ports = [...named.map((address) => Number(address.split(":").at(-1))), Number(new URL(control).port)];
  if (named.length === 0 || ports.some((port) => !Number.isInteger(port) || port <= 0))
    throw new Error(`The link ${link} or control ${control} names no port`);
  return [...new Set(ports)];
}

function adb(...args: string[]) {
  const result = spawnSync("adb", args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`adb ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return result.stdout;
}

async function startHome(scratch: string): Promise<{ child: ChildProcess; control: string }> {
  const output = join(scratch, "home.json");
  rmSync(output, { force: true });
  const child = spawn(process.execPath, ["scripts/phone-test-home.ts", output], {
    cwd: REPO,
    stdio: ["ignore", "inherit", "inherit"],
  });
  for (let waited = 0; waited < 180_000; waited += 500) {
    if (child.exitCode !== null) throw new Error(`The test home ended with ${child.exitCode} before it was ready`);
    if (existsSync(output) && readFileSync(output, "utf8").trim() !== "") {
      const { url } = JSON.parse(readFileSync(output, "utf8")) as { url: string };
      return { child, control: url };
    }
    await sleep(500);
  }
  child.kill();
  throw new Error("The test home was not ready in 3 minutes");
}

function stopHome(child: ChildProcess): Promise<void> {
  return new Promise((done) => {
    if (child.exitCode !== null) return done();
    child.once("exit", () => done());
    child.kill("SIGTERM");
    setTimeout(() => child.kill("SIGKILL"), 15_000).unref();
  });
}

/** Gradle rewrites its results for each class, so each class's are copied where the workflow keeps them. */
function keepResults(testClass: string) {
  const build = join(REPO, "android/app/build");
  const kept = join(build, "journey-results", testClass.split(".").at(-1)!);
  mkdirSync(kept, { recursive: true });
  for (const folder of ["reports/androidTests", "outputs/androidTest-results"])
    if (existsSync(join(build, folder))) cpSync(join(build, folder), join(kept, folder), { recursive: true });
}

function gradle(testClass: string, link: string, control: string): Promise<number> {
  const prefix = "-Pandroid.testInstrumentationRunnerArguments";
  const child = spawn(
    "./gradlew",
    ["--stacktrace", ":app:connectedDebugAndroidTest", `${prefix}.class=${testClass}`, `${prefix}.joinLink=${link}`, `${prefix}.control=${control}`],
    { cwd: join(REPO, "android"), stdio: "inherit" },
  );
  return new Promise((done) => {
    child.once("error", () => done(1));
    child.once("exit", (code) => done(code ?? 1));
  });
}

/**
 * Forwards each port the standby computer listens on as soon as `standby-state` names it, until `running` settles: the
 * journey starts that computer mid-run, and the phone dials it at 127.0.0.1.
 */
async function forwardStandby(control: string, running: Promise<number>) {
  let ended = false;
  void running.then(() => (ended = true));
  const forwarded = new Set<number>();
  while (!ended) {
    const answer = await fetch(`${control}/standby-state`).catch(() => null);
    const listens = answer?.ok ? (((await answer.json()) as { listens?: string[] }).listens ?? []) : [];
    for (const port of listens.map((address) => Number(address.split(":").at(-1)))) {
      if (!Number.isInteger(port) || port <= 0 || forwarded.has(port)) continue;
      adb("reverse", `tcp:${port}`, `tcp:${port}`);
      forwarded.add(port);
    }
    await sleep(1_000);
  }
}

async function main() {
  const classes = (process.argv[2] ?? "").split(",").filter(Boolean);
  if (classes.length === 0) throw new Error("usage: node scripts/android-journeys.ts <class>[,<class>...]");
  const scratch = mkdtempSync(join(tmpdir(), "android-journeys-"));
  const times: Record<string, number> = {};
  const failed: string[] = [];
  for (const testClass of classes) {
    const started = Date.now();
    const { child, control } = await startHome(scratch);
    try {
      const answer = await fetch(`${control}/link`, { method: "POST" });
      const { link } = (await answer.json()) as { link: string };
      // The stalled endpoint a `link-with-unreachable` names is the home's own for its whole life, so asking once
      // forwards it for every journey that later asks for that link.
      const stalled = (await (await fetch(`${control}/link-with-unreachable`, { method: "POST" })).json()) as { link: string };
      const ports = [...portsOf(link, control), ...portsOf(stalled.link, control)];
      // The push journey's app posts to the home's stand-in relay as it would to Infinitary's.
      const { relay } = (await (await fetch(`${control}/push-state`)).json()) as { relay: string };
      ports.push(Number(new URL(relay).port));
      const row: AndroidPartRow | undefined = ANDROID_PARTS.find((part) => part.test === testClass);
      if (row?.secondHome) {
        const second = (await (await fetch(`${control}/second-home`, { method: "POST" })).json()) as { control: string };
        const secondLink = (await (await fetch(`${second.control}/link`, { method: "POST" })).json()) as { link: string };
        ports.push(...portsOf(secondLink.link, second.control));
      }
      for (const port of new Set(ports)) adb("reverse", `tcp:${port}`, `tcp:${port}`);
      // An app still joined to an earlier home opens that home out of reach and never asks to join.
      spawnSync("adb", ["uninstall", PACKAGE], { encoding: "utf8" });
      const running = gradle(testClass, link, control);
      if (row?.standby) await forwardStandby(control, running);
      if ((await running) !== 0) failed.push(testClass);
      keepResults(testClass);
    } finally {
      await stopHome(child);
      spawnSync("adb", ["reverse", "--remove-all"], { encoding: "utf8" });
    }
    times[testClass] = Date.now() - started;
  }
  rmSync(scratch, { recursive: true, force: true });
  for (const [name, ms] of Object.entries(times)) console.log(`journey time ${name} ${ms} ms`);
  if (failed.length > 0) {
    console.error(`Failed journeys: ${failed.join(", ")}`);
    process.exit(1);
  }
}

if (process.argv[1] === import.meta.filename) await main();
