/**
 * The Android app's Google Play releases (part android-release of INF-10335's approved plan;
 * docs/android.md, "Releases on Google Play"). android-release.yml runs each command:
 *
 *   resolve        the request's version, version code, source commit and mode
 *   check-bundle   the signed bundle's own facts, before Play sees it
 *   check-listing  the listing under packaging/play-store/ against Play's limits
 *   internal       Play's internal track holds the uploaded build
 *   move           a build already on the internal track goes to the closed test or production
 *   tag            the source of a build Play confirmed is tagged android-v<version>
 *
 * Gradle Play Publisher uploads the bundle and the listing; this script reads and moves through
 * the Android Publisher API with the service account in ANDROID_PUBLISHER_CREDENTIALS. Plain Node
 * type stripping, no install.
 */
import { execFileSync } from "node:child_process";
import { createSign } from "node:crypto";
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { releaseVersion, tagRelease } from "./phone-release.ts";

export const ANDROID_PACKAGE = "com.getinfinitary.app";
type Environment = Record<string, string | undefined>;

/** What a request asks: a new build to the internal track, one built for a first upload by hand, or a move. */
export type Mode = "upload" | "hand" | "closed" | "production";

/** Play's track for each move: the closed test is Play's default closed track, `alpha`. */
export const MOVE_TRACKS = { closed: "alpha", production: "production" } as const;

/** Play refuses a version code above this (developer.android.com, "Version your app"). */
const LARGEST_VERSION_CODE = 2_100_000_000;

export function resolveRequest(env: Environment) {
  if (env.GITHUB_EVENT_NAME !== "workflow_dispatch" || env.GITHUB_REF !== "refs/heads/main") {
    throw new Error("Android releases and moves must be requested from main.");
  }
  const source = env.GITHUB_SHA ?? "";
  if (!/^[a-f0-9]{40}$/.test(source)) throw new Error("Missing exact source commit.");
  const version = releaseVersion(env.ANDROID_VERSION ?? "");
  const move = env.MOVE ?? "none";
  if (move === "none") {
    // A rerun would upload the same version code again after an upload whose outcome is unknown.
    // The bundle job runs this again itself, because rerunning failed jobs keeps resolve's outputs.
    if (env.GITHUB_RUN_ATTEMPT !== "1") {
      throw new Error("An Android release cannot be rerun. Start a new request; Play keeps whatever the earlier one uploaded.");
    }
    const run = env.GITHUB_RUN_NUMBER ?? "";
    if (!/^[1-9]\d*$/.test(run) || Number(run) > LARGEST_VERSION_CODE) throw new Error("Missing valid workflow run number.");
    if (env.BUILD) throw new Error("A build number names a build to move; leave it empty to upload a new build.");
    return { version, version_code: run, source_commit: source, mode: (env.HAND_UPLOAD === "true" ? "hand" : "upload") as Mode };
  }
  if (move !== "closed" && move !== "production") throw new Error("Move to closed or production, or choose none to upload.");
  if (env.HAND_UPLOAD === "true") throw new Error("A move sends a build Play already holds; it uploads nothing by hand.");
  const build = env.BUILD ?? "";
  if (!/^[1-9]\d*$/.test(build) || Number(build) > LARGEST_VERSION_CODE) {
    throw new Error("Name the version code of the internal-track build to move, the run number of its upload.");
  }
  return { version, version_code: build, source_commit: source, mode: move as Mode };
}

/**
 * What keeps a bundle from going to Play, from its entries (`unzip -Z1`) and jarsigner's verdict.
 * The paths are where AGP writes R8's mapping and the merged Baseline Profile in a bundle.
 */
export function bundleFindings(entries: readonly string[], jarsigner: string): string[] {
  const findings: string[] = [];
  if (!/^jar verified\.$/m.test(jarsigner) || /jar is unsigned/.test(jarsigner)) {
    findings.push("The bundle is not signed with an upload key that jarsigner verifies.");
  }
  if (!entries.includes("BUNDLE-METADATA/com.android.tools.build.profiles/baseline.prof")) {
    findings.push("The bundle carries no Baseline Profile.");
  }
  // AGP writes this mapping whether or not R8 minifies, so it proves only that Play can read crash reports.
  if (!entries.includes("BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map")) {
    findings.push("The bundle carries no R8 mapping, which Play needs to read its crash reports.");
  }
  if (!entries.includes("base/manifest/AndroidManifest.xml")) findings.push("The bundle has no base module.");
  return findings;
}

function checkBundle(path: string): string {
  const entries = execFileSync("unzip", ["-Z1", path], { encoding: "utf8" }).split("\n").filter(Boolean);
  let jarsigner: string;
  try {
    jarsigner = execFileSync("jarsigner", ["-verify", path], { encoding: "utf8" });
  } catch (error) {
    jarsigner = String((error as { stdout?: string }).stdout ?? "");
  }
  const findings = bundleFindings(entries, jarsigner);
  if (findings.length > 0) throw new Error(findings.join(" "));
  return `The bundle is signed and carries its R8 mapping and Baseline Profile (${entries.length} entries).`;
}

/** Play's listing limits (support.google.com/googleplay/android-developer/answer/9859152). */
export const LISTING_LIMITS = { "title.txt": 30, "short-description.txt": 80, "full-description.txt": 4000 } as const;

/** The catalog languages, by the locale codes Play's listings use (packaging/play-store/README.md). */
export const LISTING_LOCALES = [
  "en-US", "ar", "de-DE", "es-ES", "fr-FR", "ja-JP", "ko-KR", "pt-BR", "ru-RU", "vi", "zh-CN", "zh-TW",
] as const;

const PNG = "\x89PNG\r\n\x1a\n";

/** A PNG's width, height and whether it keeps an alpha channel, from its IHDR chunk. */
export function pngFacts(bytes: Buffer): { width: number; height: number; alpha: boolean } {
  if (bytes.subarray(0, 8).toString("latin1") !== PNG || bytes.subarray(12, 16).toString("latin1") !== "IHDR") {
    throw new Error("Not a PNG.");
  }
  const colorType = bytes[25];
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), alpha: colorType === 4 || colorType === 6 };
}

/**
 * What keeps the listing under `root` (GPP's `play` folder layout) from going to Play.
 * A move needs at least two phone screenshots, which Play asks of any track testers open.
 */
export function listingFindings(root: string, { forMove }: { forMove: boolean }): string[] {
  const findings: string[] = [];
  const listings = join(root, "listings");
  for (const locale of LISTING_LOCALES) {
    for (const [file, limit] of Object.entries(LISTING_LIMITS)) {
      const path = join(listings, locale, file);
      if (!existsSync(path)) {
        findings.push(`${locale} has no ${file}.`);
        continue;
      }
      const words = readFileSync(path, "utf8").trim();
      // Play counts characters as people see them, not UTF-16 units.
      const length = [...words].length;
      if (length === 0 || length > limit) findings.push(`${locale}'s ${file} has ${length} characters; Play takes 1 to ${limit}.`);
    }
  }
  const graphics = join(listings, "en-US", "graphics");
  const picture = (folder: string) => {
    const path = join(graphics, folder);
    return existsSync(path) ? readdirSync(path).filter((name) => name.endsWith(".png")).map((name) => join(path, name)) : [];
  };
  const [icon] = picture("icon");
  if (!icon) findings.push("The listing has no icon.");
  else {
    const facts = pngFacts(readFileSync(icon));
    if (facts.width !== 512 || facts.height !== 512) findings.push(`The icon is ${facts.width} by ${facts.height}; Play takes 512 by 512.`);
  }
  const [feature] = picture("feature-graphic");
  if (!feature) findings.push("The listing has no feature graphic.");
  else {
    const facts = pngFacts(readFileSync(feature));
    if (facts.width !== 1024 || facts.height !== 500 || facts.alpha) {
      findings.push(`The feature graphic is ${facts.width} by ${facts.height}${facts.alpha ? " with alpha" : ""}; Play takes 1024 by 500 without alpha.`);
    }
  }
  const screenshots = picture("phone-screenshots");
  for (const path of screenshots) {
    const facts = pngFacts(readFileSync(path));
    const [short, long] = [Math.min(facts.width, facts.height), Math.max(facts.width, facts.height)];
    if (facts.alpha || short < 320 || long > 3840 || long > 2 * short) {
      findings.push(`${path} is ${facts.width} by ${facts.height}${facts.alpha ? " with alpha" : ""}; Play takes sides of 320 to 3,840 pixels, at most twice as long as wide, without alpha.`);
    }
  }
  if (forMove && screenshots.length < 2) {
    findings.push(`The listing has ${screenshots.length} phone screenshots; Play shows testers a listing only with at least 2.`);
  }
  return findings;
}

type ServiceAccount = { client_email: string; private_key: string; token_uri?: string };

/** A short-lived Android Publisher token for the service account, by Google's signed-assertion grant. */
export async function playToken(credentials: string, request: typeof fetch = fetch, now = Date.now): Promise<string> {
  let account: ServiceAccount;
  try {
    account = JSON.parse(credentials) as ServiceAccount;
  } catch {
    throw new Error("ANDROID_PUBLISHER_CREDENTIALS is not a service account's JSON key.");
  }
  if (!account.client_email || !account.private_key) throw new Error("ANDROID_PUBLISHER_CREDENTIALS is not a service account's JSON key.");
  const audience = account.token_uri ?? "https://oauth2.googleapis.com/token";
  const issued = Math.floor(now() / 1000);
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/androidpublisher",
    aud: audience,
    iat: issued,
    exp: issued + 600,
  })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(account.private_key).toString("base64url");
  const response = await request(audience, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }),
    signal: AbortSignal.timeout(30_000),
  });
  const answer = (await response.json().catch(() => null)) as { access_token?: string } | null;
  if (!response.ok || !answer?.access_token) throw new Error(`Google refused the service account's token request with HTTP ${response.status}.`);
  return answer.access_token;
}

export type PlayCall = (method: string, path: string, body?: unknown) => Promise<unknown>;

/** Calls under one app's Android Publisher API; Play's answer about what was asked fails the call. */
export function playCaller(token: string, request: typeof fetch = fetch): PlayCall {
  return async (method, path, body) => {
    const response = await request(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${ANDROID_PACKAGE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await response.text();
    if (!response.ok) {
      const reason = (() => {
        try {
          return (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? "";
        } catch {
          return "";
        }
      })();
      throw new Error(`Play answered HTTP ${response.status} to ${method} ${path}${reason ? `: ${reason}` : ""}.`);
    }
    return text ? JSON.parse(text) : null;
  };
}

type Release = { name?: string; versionCodes?: string[]; status?: string };
type Track = { track?: string; releases?: Release[] };

/** Reads one track inside a throwaway edit, which is deleted again: a read never commits. */
async function readTrack(call: PlayCall, track: string): Promise<Track> {
  const edit = (await call("POST", "/edits", {})) as { id: string };
  try {
    return (await call("GET", `/edits/${edit.id}/tracks/${track}`)) as Track;
  } finally {
    await call("DELETE", `/edits/${edit.id}`);
  }
}

function holds(track: Track, versionCode: string): Release | undefined {
  return track.releases?.find((release) => release.versionCodes?.includes(versionCode));
}

/** Play's internal track holds the build in a release that reached testers (status completed). */
export async function confirmInternal(call: PlayCall, versionCode: string): Promise<string> {
  const release = holds(await readTrack(call, "internal"), versionCode);
  if (!release) throw new Error(`Play's internal track holds no release with version code ${versionCode}.`);
  if (release.status !== "completed") throw new Error(`Play's internal release of version code ${versionCode} is ${release.status ?? "without a status"}, not completed.`);
  return `Play's internal track holds version code ${versionCode} (${release.name ?? "unnamed"}), completed.`;
}

/**
 * Sends a build the internal track holds to the closed test or production, in one committed edit
 * that replaces the target track's releases with this one. Only a build testers already had moves.
 */
export async function moveBuild(call: PlayCall, mode: "closed" | "production", versionCode: string, version: string): Promise<string> {
  const target = MOVE_TRACKS[mode];
  const edit = (await call("POST", "/edits", {})) as { id: string };
  let committed = false;
  try {
    const internal = (await call("GET", `/edits/${edit.id}/tracks/internal`)) as Track;
    if (holds(internal, versionCode)?.status !== "completed") {
      throw new Error(`Play's internal track holds no completed release with version code ${versionCode}; only a build testers already had moves.`);
    }
    await call("PUT", `/edits/${edit.id}/tracks/${target}`, {
      track: target,
      releases: [{ name: version, versionCodes: [versionCode], status: "completed" }],
    });
    await call("POST", `/edits/${edit.id}:commit`);
    committed = true;
  } finally {
    if (!committed) await call("DELETE", `/edits/${edit.id}`).catch(() => undefined);
  }
  return `Play's ${target} track now offers version code ${versionCode} (${version}); Play reviews it before people get it.`;
}

async function main() {
  const env = process.env;
  const command = process.argv[2];
  const say = (line: string) => {
    console.log(line);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
  };
  if (command === "resolve") {
    const lines = Object.entries(resolveRequest(env)).map(([key, value]) => `${key}=${value}`).join("\n") + "\n";
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, lines); else process.stdout.write(lines);
    return;
  }
  if (command === "check-bundle") return say(checkBundle(resolve(process.argv[3] ?? "")));
  if (command === "check-listing") {
    const findings = listingFindings(resolve(process.argv[3] ?? "packaging/play-store"), { forMove: process.argv[4] === "--move" });
    if (findings.length > 0) throw new Error(findings.join("\n"));
    return say("The listing has every language within Play's limits and its pictures at Play's sizes.");
  }
  if (command === "tag") {
    // tagRelease reads PHONE_VERSION; the Android tags keep their own prefix.
    return say(await tagRelease({ ...env, PHONE_VERSION: env.ANDROID_VERSION }, fetch, "android-v"));
  }
  const versionCode = env.VERSION_CODE ?? "";
  if (!/^[1-9]\d*$/.test(versionCode)) throw new Error("Missing VERSION_CODE.");
  const call = playCaller(await playToken(env.ANDROID_PUBLISHER_CREDENTIALS ?? ""));
  if (command === "internal") {
    say(await confirmInternal(call, versionCode));
    // Play offers no API for the pre-launch report, so the summary says where it is read.
    return say(`Play's pre-launch report for version code ${versionCode} is in Play Console, Test and release, Pre-launch report; it appears within about an hour of the upload.`);
  }
  if (command === "move") {
    const mode = env.MODE;
    if (mode !== "closed" && mode !== "production") throw new Error("Set MODE to closed or production.");
    return say(await moveBuild(call, mode, versionCode, releaseVersion(env.ANDROID_VERSION ?? "")));
  }
  throw new Error("Use resolve, check-bundle, check-listing, internal, move or tag.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "The Android release failed.");
    process.exitCode = 1;
  });
}
