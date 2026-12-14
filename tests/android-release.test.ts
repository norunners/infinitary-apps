import { generateKeyPairSync, verify } from "node:crypto";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  bundleFindings,
  confirmInternal,
  LISTING_LOCALES,
  listingFindings,
  moveBuild,
  type PlayCall,
  playToken,
  resolveRequest,
} from "../scripts/android-release.ts";
import { isPseudoLanguage } from "../src/shared/i18n/languages";
import { CATALOG_LANGUAGES } from "../src/shared/i18n/messages.generated";
import { loadYamlFile } from "./helpers/releaseWorkflows";

// Part android-release of the approved Android plan (docs/android.md, "Releases on Google Play"): only a dispatch on
// main uploads, a rerun never uploads the same version code again, a move needs the build it moves, the bundle Play
// gets is signed and carries its R8 mapping and Baseline Profile, and a move to testers or people needs the captain's yes.
const dispatch = {
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/main",
  GITHUB_SHA: "45334c2816cc738a8a7f21f3d2c9d85ddeae04af",
  GITHUB_RUN_NUMBER: "7",
  GITHUB_RUN_ATTEMPT: "1",
  ANDROID_VERSION: "0.1.0",
};

describe("an Android release request", () => {
  it("uploads from main with the run number as the version code", () => {
    expect(resolveRequest(dispatch)).toEqual({
      version: "0.1.0",
      version_code: "7",
      source_commit: dispatch.GITHUB_SHA,
      mode: "upload",
    });
    expect(resolveRequest({ ...dispatch, HAND_UPLOAD: "true" }).mode).toBe("hand");
  });

  it("refuses a branch, a rerun, a version with a prefix and a build number on an upload", () => {
    expect(() => resolveRequest({ ...dispatch, GITHUB_REF: "refs/heads/inf/some-branch" })).toThrow(
      "from main",
    );
    expect(() => resolveRequest({ ...dispatch, GITHUB_EVENT_NAME: "push" })).toThrow("from main");
    expect(() => resolveRequest({ ...dispatch, GITHUB_RUN_ATTEMPT: "2" })).toThrow(
      "cannot be rerun",
    );
    expect(() => resolveRequest({ ...dispatch, ANDROID_VERSION: "v0.1.0" })).toThrow();
    expect(() => resolveRequest({ ...dispatch, BUILD: "5" })).toThrow("leave it empty");
  });

  it("moves a named build to the closed test or production, and only a named one", () => {
    expect(
      resolveRequest({ ...dispatch, MOVE: "closed", BUILD: "5", GITHUB_RUN_ATTEMPT: "2" }),
    ).toEqual({
      version: "0.1.0",
      version_code: "5",
      source_commit: dispatch.GITHUB_SHA,
      mode: "closed",
    });
    expect(resolveRequest({ ...dispatch, MOVE: "production", BUILD: "5" }).mode).toBe("production");
    expect(() => resolveRequest({ ...dispatch, MOVE: "closed" })).toThrow("Name the version code");
    expect(() => resolveRequest({ ...dispatch, MOVE: "beta", BUILD: "5" })).toThrow(
      "closed or production",
    );
    expect(() =>
      resolveRequest({ ...dispatch, MOVE: "closed", BUILD: "5", HAND_UPLOAD: "true" }),
    ).toThrow();
  });
});

// Formal verification, a bounded check: every request below, run on resolveRequest itself. The rule, from the plan
// and docs/android.md: a request resolves only when it is a dispatch on main, and then an upload only on its first
// attempt and without a build number, and a move only to the closed test or production, naming a valid build, with
// no hand upload.
describe("which Android release requests resolve", () => {
  const events = ["workflow_dispatch", "push", "pull_request", "workflow_run"];
  const refs = [
    "refs/heads/main",
    "refs/heads/inf/a-branch",
    "refs/heads/main-copy",
    "refs/tags/v1.0.0",
    "refs/pull/1/merge",
  ];
  const attempts = ["1", "2", "3"];
  const moves = ["none", "closed", "production", "beta", ""];
  const builds = ["", "5", "0", "05", "abc", "2100000001"];
  const hands = ["false", "true"];

  it("resolves exactly the requests the rule allows, across every combination of these inputs", () => {
    let cases = 0;
    for (const event of events)
      for (const ref of refs)
        for (const attempt of attempts)
          for (const move of moves)
            for (const build of builds)
              for (const hand of hands) {
                cases++;
                const fromMain = event === "workflow_dispatch" && ref === "refs/heads/main";
                const validBuild = /^[1-9]\d*$/.test(build) && Number(build) <= 2_100_000_000;
                const allowed =
                  fromMain &&
                  (move === "none"
                    ? attempt === "1" && build === ""
                    : (move === "closed" || move === "production") &&
                      validBuild &&
                      hand === "false");
                const env = {
                  ...dispatch,
                  GITHUB_EVENT_NAME: event,
                  GITHUB_REF: ref,
                  GITHUB_RUN_ATTEMPT: attempt,
                  MOVE: move,
                  BUILD: build,
                  HAND_UPLOAD: hand,
                };
                const label = JSON.stringify({ event, ref, attempt, move, build, hand });
                if (!allowed) {
                  expect(() => resolveRequest(env), label).toThrow();
                  continue;
                }
                const mode = move === "none" ? (hand === "true" ? "hand" : "upload") : move;
                expect(resolveRequest(env), label).toEqual({
                  version: "0.1.0",
                  version_code: move === "none" ? dispatch.GITHUB_RUN_NUMBER : build,
                  source_commit: dispatch.GITHUB_SHA,
                  mode,
                });
              }
    expect(cases).toBe(
      events.length * refs.length * attempts.length * moves.length * builds.length * hands.length,
    );
  });
});

describe("the bundle Play gets", () => {
  // The entries AGP writes into a release bundle, as `unzip -Z1` lists them for this app's bundleRelease.
  const entries = [
    "BUNDLE-METADATA/com.android.tools.build.profiles/baseline.prof",
    "BUNDLE-METADATA/com.android.tools.build.profiles/baseline.profm",
    "BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map",
    "BUNDLE-METADATA/com.android.tools/r8.json",
    "base/manifest/AndroidManifest.xml",
    "base/dex/classes.dex",
    "META-INF/UPLOAD.SF",
    "META-INF/UPLOAD.RSA",
    "META-INF/MANIFEST.MF",
  ];
  const signed = "jar verified.\n";
  const unsigned = "jar is unsigned.\n";

  it("passes a signed bundle with its R8 mapping and Baseline Profile", () => {
    expect(bundleFindings(entries, signed)).toEqual([]);
  });

  it("refuses an unsigned bundle, one without the R8 mapping and one without a Baseline Profile", () => {
    expect(bundleFindings(entries, unsigned)).toEqual([
      "The bundle is not signed with an upload key that jarsigner verifies.",
    ]);
    expect(
      bundleFindings(
        entries.filter((entry) => !entry.endsWith("proguard.map")),
        signed,
      ),
    ).toEqual(["The bundle carries no R8 mapping, which Play needs to read its crash reports."]);
    expect(
      bundleFindings(
        entries.filter((entry) => !entry.endsWith("baseline.prof")),
        signed,
      ),
    ).toEqual(["The bundle carries no Baseline Profile."]);
  });
});

describe("the Play listing under packaging/play-store", () => {
  it("has every catalog language within Play's limits and its pictures at Play's sizes", () => {
    expect(listingFindings("packaging/play-store", { forMove: false })).toEqual([]);
    // Play's locale codes (support.google.com/googleplay/android-developer/answer/9844778): a catalog
    // language missing here fails until the listing gains its folder.
    const playCode: Record<string, string> = {
      en: "en-US",
      ar: "ar",
      de: "de-DE",
      es: "es-ES",
      fr: "fr-FR",
      ja: "ja-JP",
      ko: "ko-KR",
      "pt-BR": "pt-BR",
      ru: "ru-RU",
      vi: "vi",
      "zh-Hans": "zh-CN",
      "zh-Hant": "zh-TW",
    };
    expect([...LISTING_LOCALES].sort()).toEqual(
      CATALOG_LANGUAGES.filter((tag) => !isPseudoLanguage(tag))
        .map((tag) => playCode[tag] ?? `no Play code for ${tag}`)
        .sort(),
    );
  });

  it("refuses a move while the listing has fewer than two phone screenshots", () => {
    expect(listingFindings("packaging/play-store", { forMove: true })).toEqual([
      "The listing has 0 phone screenshots; Play shows testers a listing only with at least 2.",
    ]);
  });

  it("counts characters as people see them and refuses words past Play's limit", () => {
    const root = mkdtempSync(join(tmpdir(), "play-listing-"));
    try {
      cpSync("packaging/play-store/listings", join(root, "listings"), { recursive: true });
      // 30 Japanese characters are 30 to Play, though UTF-8 takes 90 bytes for them.
      writeFileSync(join(root, "listings/ja-JP/title.txt"), "あ".repeat(30));
      expect(listingFindings(root, { forMove: false })).toEqual([]);
      writeFileSync(join(root, "listings/ja-JP/title.txt"), "あ".repeat(31));
      expect(listingFindings(root, { forMove: false })).toEqual([
        "ja-JP's title.txt has 31 characters; Play takes 1 to 30.",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("Play's tracks", () => {
  // A stand-in for the Android Publisher API that answers as Play does and records each call.
  function play(tracks: Record<string, unknown>) {
    const calls: string[] = [];
    const call: PlayCall = async (method, path, body) => {
      calls.push(`${method} ${path}${body === undefined ? "" : ` ${JSON.stringify(body)}`}`);
      if (method === "POST" && path === "/edits")
        return { id: "edit-1", expiryTimeSeconds: "1796710000" };
      const track = /^\/edits\/edit-1\/tracks\/(\w+)$/.exec(path)?.[1];
      if (method === "GET" && track) return tracks[track] ?? { track, releases: [] };
      if (method === "PUT" && track) return body;
      if (method === "POST" && path === "/edits/edit-1:commit") return { id: "edit-1" };
      if (method === "DELETE") return null;
      throw new Error(`Unexpected ${method} ${path}`);
    };
    return { call, calls };
  }
  const internal = {
    internal: {
      track: "internal",
      releases: [{ name: "0.1.0", versionCodes: ["7"], status: "completed" }],
    },
  };

  it("confirms a build on the internal track and never commits the read's edit", async () => {
    const { call, calls } = play(internal);
    await expect(confirmInternal(call, "7")).resolves.toBe(
      "Play's internal track holds version code 7 (0.1.0), completed.",
    );
    expect(calls).toEqual([
      "POST /edits {}",
      "GET /edits/edit-1/tracks/internal",
      "DELETE /edits/edit-1",
    ]);
    await expect(confirmInternal(play({}).call, "7")).rejects.toThrow(
      "holds no release with version code 7",
    );
    const draft = {
      internal: { track: "internal", releases: [{ versionCodes: ["7"], status: "draft" }] },
    };
    await expect(confirmInternal(play(draft).call, "7")).rejects.toThrow("is draft, not completed");
  });

  it("moves an internal build to Play's closed track in one committed edit", async () => {
    const { call, calls } = play(internal);
    await expect(moveBuild(call, "closed", "7", "0.1.0")).resolves.toContain(
      "alpha track now offers version code 7",
    );
    expect(calls).toEqual([
      "POST /edits {}",
      "GET /edits/edit-1/tracks/internal",
      'PUT /edits/edit-1/tracks/alpha {"track":"alpha","releases":[{"name":"0.1.0","versionCodes":["7"],"status":"completed"}]}',
      "POST /edits/edit-1:commit",
    ]);
  });

  it("moves no build the internal track lacks, and deletes the edit it opened", async () => {
    const { call, calls } = play(internal);
    await expect(moveBuild(call, "production", "8", "0.1.0")).rejects.toThrow(
      "only a build testers already had moves",
    );
    expect(calls).toEqual([
      "POST /edits {}",
      "GET /edits/edit-1/tracks/internal",
      "DELETE /edits/edit-1",
    ]);
  });

  it("asks Google for a token with a signed assertion for the Android Publisher scope", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const credentials = JSON.stringify({
      type: "service_account",
      client_email: "play-release@infinitary.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
      token_uri: "https://oauth2.googleapis.com/token",
    });
    let assertion = "";
    const request = (async (_url: string, init: RequestInit) => {
      assertion = new URLSearchParams(String(init.body)).get("assertion") ?? "";
      return new Response(JSON.stringify({ access_token: "ya29.token", expires_in: 3599 }), {
        status: 200,
      });
    }) as typeof fetch;
    await expect(playToken(credentials, request, () => 1_796_700_000_000)).resolves.toBe(
      "ya29.token",
    );
    const [header = "", claims = "", signature = ""] = assertion.split(".");
    expect(
      verify(
        "RSA-SHA256",
        Buffer.from(`${header}.${claims}`),
        publicKey,
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({
      iss: "play-release@infinitary.iam.gserviceaccount.com",
      scope: "https://www.googleapis.com/auth/androidpublisher",
      aud: "https://oauth2.googleapis.com/token",
      iat: 1_796_700_000,
      exp: 1_796_700_600,
    });
    await expect(playToken("not json", request)).rejects.toThrow(
      "not a service account's JSON key",
    );
  });
});

describe("android-release.yml", () => {
  type Job = {
    environment?: string;
    permissions?: Record<string, string>;
    steps?: { name?: string; run?: string }[];
  };
  const { jobs } = loadYamlFile(".github/workflows/android-release.yml") as {
    jobs: Record<string, Job>;
  };

  it("keeps Play's credentials and the upload key in jobs of the main-only android-release environment", () => {
    const holding = Object.entries(jobs)
      .filter(([, job]) => /secrets\./.test(JSON.stringify(job)))
      .map(([id, job]) => [id, job.environment]);
    expect(holding).toEqual([
      ["bundle", "android-release"],
      ["internal", "android-release"],
      ["move", "android-release"],
    ]);
  });

  // Re-run failed jobs keeps the resolve job's outputs and never runs it again, so the bundle job must refuse
  // a rerun itself before the upload key exists.
  it("refuses an upload rerun inside the bundle job before the upload key is laid out", () => {
    const steps = jobs.bundle?.steps ?? [];
    const refusal = steps.findIndex((step) => /android-release\.ts resolve\b/.test(step.run ?? ""));
    const key = steps.findIndex((step) =>
      /secrets\.ANDROID_UPLOAD_KEYSTORE/.test(JSON.stringify(step)),
    );
    expect(refusal).toBeGreaterThanOrEqual(0);
    expect(key).toBeGreaterThan(refusal);
  });

  it("lets only the tag job's token write", () => {
    const writing = Object.entries(jobs)
      .filter(([, job]) => job.permissions?.contents === "write")
      .map(([id]) => id);
    expect(writing).toEqual(["tag"]);
  });
});
