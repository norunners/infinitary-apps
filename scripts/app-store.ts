/**
 * The App Store step's own parts, around the shared review-submission tool the App Store workflow runs
 * (.github/workflows/app-store.yml; docs/ios.md, "App Store releases"):
 *
 *   node scripts/app-store.ts release                 refuses a listing record that does not go live on approval
 *   node scripts/app-store.ts contact --out <file>    the tool's settings with TestFlight's review contact, read from Apple
 *   node scripts/app-store.ts evidence --out <file>   the readiness evidence the tool checks, as base64
 *
 * It holds no Apple credential: contact reads Apple with GET alone, through the team key its step passes in the
 * environment.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { legacyJobName } from "./ci-job-names.mjs";
import { type Run, testFlightBuilds } from "./phone-order.ts";
import { type AppleRead, appleReader, BETA_REJECTED } from "./phone-release.ts";
import { readPhoneReleaseArchive } from "./phone-release-archive.ts";
import { PHONE_PARTS, phonePassName } from "./phone-test-plan.ts";

const ROOT = resolve(import.meta.dirname, "..");
const CONFIG = join(ROOT, "packaging/app-store/app-review.config.json");
type Environment = Record<string, string | undefined>;
type Config = {
  app: { appId: string };
  github: { repository: string };
  env: { version: string };
  manifest: { directory: string[] };
  listing: { sourcePath: string[]; localizations: { locale: string; sourcePath: string[] }[] };
  evidence: { gateName: string; schemaVersion: number; layers: string[] };
  reviewDetails: Record<string, unknown>;
};
const readConfig = (): Config => JSON.parse(readFileSync(CONFIG, "utf8"));

const CONTACT_FIELDS = ["contactFirstName", "contactLastName", "contactPhone", "contactEmail"] as const;
type ContactField = typeof CONTACT_FIELDS[number];

/**
 * The committed settings with the contact TestFlight's Test Information holds for the settings' app, which Apple required
 * before Beta App Review took a build. One GET that asks for those four fields alone, so the demo account's sign-in never
 * leaves Apple. A refusal names the missing fields and never a value, since the step's log is public.
 */
export async function testFlightContactConfig(config: Config, read: AppleRead) {
  const app = config.app.appId;
  if (!/^\d+$/.test(app)) throw new Error("The App Store settings name no numeric app");
  const answer = await read(`/v1/betaAppReviewDetails?filter[app]=${app}&fields[betaAppReviewDetails]=${CONTACT_FIELDS.join(",")}`);
  const [details, ...more] = answer.data;
  if (!details || more.length) throw new Error(`App Store Connect answered ${answer.data.length} sets of TestFlight review details for app ${app}, not one`);
  const attributes = details.attributes ?? {};
  const value = (field: ContactField) => { const each = attributes[field]; return typeof each === "string" ? each.trim() : ""; };
  const missing = CONTACT_FIELDS.filter((field) => !value(field));
  if (missing.length) throw new Error(`TestFlight's Test Information for app ${app} has no ${missing.join(", ")}: Apple's reviewers reach this contact, so fill it in App Store Connect.`);
  return { ...config, reviewDetails: { ...config.reviewDetails, ...Object.fromEntries(CONTACT_FIELDS.map((field) => [field, value(field)])) } };
}

/** Every version goes live as soon as Apple approves it, the first one too: the captain's pick on INF-7401. The tool
 * also takes MANUAL, so the step refuses any other record before it opens a journal or reaches Apple. */
export const RELEASE_TYPE = "AFTER_APPROVAL";

/** The build a version's approved listing record names, and the cycle the evidence binds. */
export function approvedRelease(config: Config, version: string, root = ROOT): { build: string; reviewCycle: string } {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Name the phone version, such as 1.2.0");
  const path = join(root, ...config.manifest.directory, `${version}.json`);
  let manifest: { release?: { build?: unknown; reviewCycle?: unknown; releaseType?: unknown } };
  try { manifest = JSON.parse(readFileSync(path, "utf8")); }
  catch { throw new Error(`No approved listing record for ${version} at ${config.manifest.directory.join("/")}/${version}.json`); }
  const { build, reviewCycle, releaseType } = manifest.release ?? {};
  if (typeof build !== "string" || typeof reviewCycle !== "string") throw new Error(`The listing record for ${version} names no build or review cycle`);
  if (releaseType !== RELEASE_TYPE) throw new Error(`The listing record for ${version} releases ${String(releaseType)}; every version goes live on approval (${RELEASE_TYPE})`);
  return { build, reviewCycle };
}

/** Every address a listing file names: the privacy policy, support and marketing pages. */
export function listingPages(config: Config, root = ROOT): string[] {
  const pages = new Set<string>();
  for (const path of [config.listing.sourcePath, ...config.listing.localizations.map((each) => each.sourcePath)]) {
    for (const match of readFileSync(join(root, ...path), "utf8").matchAll(/^(?:Privacy Policy|Support|Marketing) URL: `(https:\/\/[^`]+)`$/gm)) pages.add(match[1]!);
  }
  return [...pages];
}

/** The help site's page that holds the video of the app joined to a real computer, which the review notes name. */
export const PAIRING_VIDEO_PAGE = "https://docs.getinfinitary.com/iphone-and-ipad/";
/** An embedded video: an HTML video element, or a YouTube or Vimeo player. */
export const holdsVideo = (html: string) => /<video[\s>]|youtube(?:-nocookie)?\.com\/embed\/|player\.vimeo\.com\/video\//i.test(html);

/** The passes of the phone check that drive the sample, which the pictures and the review notes show: its part on the
 * iPhone and on each device beyond it that its row names. */
export const SAMPLE_PASSES = (() => {
  const row = PHONE_PARTS.find((part) => part.name === "sample");
  if (!row) throw new Error("The phone check has no sample part");
  return ["iphone" as const, ...(row.devices ?? [])].map((device) => phonePassName({ device, part: row.name, round: 1 }));
})();

type GitHubRead = (path: string) => Promise<{ status: number; body: any }>;
/** A job's whole log as text, or undefined when GitHub keeps none. */
type ReadLog = (job: number) => Promise<string | undefined>;
type Fetch = (url: string) => Promise<{ status: number; text(): Promise<string> }>;
type Layer = { id: string; status: "pass" | "fail"; detail: string };
type Job = { id: number; name: string; status: string; conclusion: string | null };

/**
 * The build Apple confirmed on TestFlight, and the phone check of the run that built it. A build's number is its release
 * run's number past the archived offset, then the attempt (scripts/phone-release.ts), and a release never reruns its
 * upload, so every build is attempt 1. Apple confirming it is `testFlightBuilds`' reading, the one the desktop's phone
 * order uses: the release run's availability job passed, or a later status check of that build did; the run's own end is
 * not read. App Review takes a build TestFlight's Beta App Review has not passed yet, so outside testers need not have it,
 * but a build Beta App Review rejected is refused. The phone check is that run's first attempt: every dealt job passed,
 * and their logs show each sample pass ended with 0, so a deal that left the sample out never passes.
 */
/** Whether a line of the external testing job's log says Beta App Review rejected the job's build: each run names one
 * build, and the refusal ends the line, after any group's quoted name. */
export function betaRejected(line: string): boolean {
  return line.replace(/^\S+Z /, "").trimEnd().endsWith(BETA_REJECTED);
}

export async function phoneCheckLayer(read: GitHubRead, readLog: ReadLog, repository: string, build: string, offset: number): Promise<Layer> {
  const id = "phone-check";
  const fail = (detail: string): Layer => ({ id, status: "fail", detail });
  const [number, attempt, extra] = build.split(".").map(Number);
  const runNumber = number! - offset;
  if (!Number.isInteger(runNumber) || runNumber < 1 || attempt !== 1 || extra !== undefined) return fail(`Build ${build} is not one the TestFlight workflow numbers`);
  let release: Run | undefined;
  const checks: Run[] = [];
  for (let page = 1; !release && page <= 10; page++) {
    const answer = await read(`/repos/${repository}/actions/workflows/ios-release.yml/runs?event=workflow_dispatch&branch=main&per_page=100&page=${page}`);
    if (answer.status !== 200) return fail(`The TestFlight runs could not be read (${answer.status})`);
    const runs = answer.body.workflow_runs as Run[];
    // Newest first, so every status check of this build comes before the run that built it.
    checks.push(...runs.filter((run) => run.display_title.endsWith(`check build ${build}`)));
    release = runs.find((run) => run.run_number === runNumber && !/check build \d+\.\d+$/.test(run.display_title));
    if (runs.length < 100) break;
  }
  if (!release) return fail(`No TestFlight run on main built ${build}`);
  const latestJobs = async (run: Run) => {
    const answer = await read(`/repos/${repository}/actions/runs/${run.id}/jobs?per_page=100`);
    if (answer.status !== 200) throw new Error(`The jobs of TestFlight run ${run.id} could not be read (${answer.status})`);
    return answer.body.jobs as Job[];
  };
  let available: boolean;
  try { available = (await testFlightBuilds([...checks, release], latestJobs, offset)).some((each) => each.build === build); }
  catch (error) { return fail((error as Error).message); }
  if (!available) return fail(`Apple never confirmed build ${build} on TestFlight`);
  // Beta App Review's rejection is the external testing job's failure, in the release run or a later status check.
  try {
    for (const run of [release, ...checks]) {
      const job = (await latestJobs(run)).find((each) => legacyJobName(each.name) === "Add the build to external testing");
      const log = job && (await readLog(job.id));
      if (log?.split("\n").some(betaRejected)) return fail(`Beta App Review rejected build ${build}`);
    }
  } catch (error) { return fail((error as Error).message); }
  const first = await read(`/repos/${repository}/actions/runs/${release.id}/attempts/1/jobs?per_page=100`);
  if (first.status !== 200) return fail(`The TestFlight run's first attempt could not be read (${first.status})`);
  const jobs = first.body.jobs as Job[];
  if (jobs.find((job) => legacyJobName(job.name) === "Sign and upload")?.conclusion !== "success") return fail(`The TestFlight run's first attempt did not upload ${build}`);
  const dealt = jobs.flatMap((job) => {
    const deal = /^Phone checks \/ Phone checks \(job (\d+) of (\d+)/.exec(legacyJobName(job.name));
    return deal ? [{ job, place: Number(deal[1]), of: Number(deal[2]) }] : [];
  });
  const of = dealt[0]?.of ?? 0;
  const places = dealt.map((each) => (each.of === of ? each.place : 0)).sort((a, b) => a - b).join();
  if (!of || places !== Array.from({ length: of }, (_, index) => index + 1).join())
    return fail("The TestFlight run's first attempt does not hold every dealt phone check job");
  const failed = dealt.filter((each) => each.job.conclusion !== "success");
  if (failed.length) return fail(`The phone check did not pass: ${failed.map((each) => each.job.name).join(", ")}`);
  const passed = new Set<string>();
  for (const { job } of dealt) {
    const log = await readLog(job.id);
    if (log === undefined) return fail(`GitHub keeps no log of ${job.name}, so nothing shows the sample passed`);
    for (const pass of SAMPLE_PASSES) if (log.split("\n").some((line) => line.replace(/^\S+Z /, "").startsWith(`${pass}: ended with 0 after `))) passed.add(pass);
  }
  const missing = SAMPLE_PASSES.filter((pass) => !passed.has(pass));
  if (missing.length) return fail(`The phone check's logs show no passed ${missing.join(" or ")}`);
  return { id, status: "pass", detail: `TestFlight run ${release.id} uploaded ${build}, Apple confirmed it on TestFlight, and its first attempt passed all ${of} phone check jobs, ${SAMPLE_PASSES.join(" and ")} among them` };
}

export async function pagesLayer(fetchPage: Fetch, pages: string[]): Promise<Layer> {
  const failed: string[] = [];
  for (const page of pages) {
    const status = await fetchPage(page).then((answer) => answer.status, () => 0);
    if (status !== 200) failed.push(`${page} (${status || "no answer"})`);
  }
  return failed.length ? { id: "listing-pages", status: "fail", detail: `These listing pages did not answer: ${failed.join(", ")}` }
    : { id: "listing-pages", status: "pass", detail: `All ${pages.length} listing pages answered` };
}

export async function videoLayer(fetchPage: Fetch): Promise<Layer> {
  const answer = await fetchPage(PAIRING_VIDEO_PAGE).catch(() => undefined);
  const html = answer?.status === 200 ? await answer.text() : "";
  return holdsVideo(html) ? { id: "pairing-video", status: "pass", detail: `${PAIRING_VIDEO_PAGE} holds the pairing video` }
    : { id: "pairing-video", status: "fail", detail: `${PAIRING_VIDEO_PAGE} holds no video, and the review notes send reviewers there for one` };
}

/** The evidence the tool's `demoPreflight` check reads: a pass only when every configured layer passed. */
export function evidenceDocument(config: Config, reviewCycle: string, layers: Layer[], now: Date) {
  const missing = config.evidence.layers.filter((id) => !layers.some((layer) => layer.id === id));
  if (missing.length) throw new Error(`No check produced ${missing.join(", ")}`);
  return {
    gate: config.evidence.gateName,
    schemaVersion: config.evidence.schemaVersion,
    verdict: layers.every((layer) => layer.status === "pass") ? "pass" : "fail",
    config: { reviewCycle },
    layers,
    generatedUtc: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
}

async function main(env: Environment) {
  const [command, ...rest] = process.argv.slice(2);
  const config = readConfig();
  const out = rest[0] === "--out" ? rest[1] : undefined;
  if (command === "release") {
    const { build } = approvedRelease(config, env[config.env.version] ?? "");
    console.log(`The listing record names build ${build} and goes live on approval`);
    return;
  }
  if (command === "contact") {
    if (!out) throw new Error("Pass --out with the run's own settings file");
    writeFileSync(out, `${JSON.stringify(await testFlightContactConfig(config, appleReader(env)), null, 2)}\n`, { mode: 0o600 });
    console.log(`Wrote the run's settings with TestFlight's review contact for app ${config.app.appId}: ${CONTACT_FIELDS.join(", ")} are all present; no value is printed`);
    return;
  }
  if (command === "evidence") {
    if (!out) throw new Error("Pass --out with the file the evidence goes to");
    const repository = env.GITHUB_REPOSITORY ?? "";
    if (repository !== config.github.repository) throw new Error(`Evidence comes only from ${config.github.repository}`);
    const token = env.GITHUB_TOKEN;
    if (!token) throw new Error("Pass GITHUB_TOKEN to read the TestFlight run");
    const { build, reviewCycle } = approvedRelease(config, env[config.env.version] ?? "");
    const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
    const read: GitHubRead = async (path) => {
      const answer = await fetch(`https://api.github.com${path}`, { headers });
      return { status: answer.status, body: answer.status === 200 ? await answer.json() : undefined };
    };
    // GitHub answers a log with a redirect to its storage; fetch drops the token on that other host.
    const readLog: ReadLog = async (job) => {
      const answer = await fetch(`https://api.github.com/repos/${repository}/actions/jobs/${job}/logs`, { headers, redirect: "follow" });
      return answer.status === 200 ? await answer.text() : undefined;
    };
    const fetchPage: Fetch = (url) => fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20_000) });
    const layers = [
      await phoneCheckLayer(read, readLog, repository, build, readPhoneReleaseArchive(repository)?.lastRun ?? 0),
      await pagesLayer(fetchPage, listingPages(config)),
      await videoLayer(fetchPage),
    ];
    for (const layer of layers) console.log(`${layer.status === "pass" ? "Passed" : "Failed"} ${layer.id}: ${layer.detail}`);
    const document = evidenceDocument(config, reviewCycle, layers, new Date());
    if (document.verdict !== "pass") throw new Error("The App Store evidence did not pass; nothing goes to Apple");
    writeFileSync(out, Buffer.from(JSON.stringify(document)).toString("base64"), { mode: 0o600 });
    return;
  }
  throw new Error("Use release, contact --out <file> or evidence --out <file>");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.env);
