import { generateKeyPairSync, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { inflateSync } from "node:zlib";
import { data, Evaluator, Lexer, Parser } from "@actions/expressions";
import { describe, expect, it } from "vitest";
import {
  type AppleRead,
  type AppleWrite,
  appleCredentials,
  appleReader,
  appleWriter,
  buildNumber,
  checkReady,
  findPhoneApp,
  PHONE,
  readBuild,
  releaseVersion,
  resolveRelease,
  shareExternally,
  tagRelease,
  waitForBuild,
} from "../scripts/phone-release";
import { workflowString, workflowValue } from "./helpers/releaseWorkflows";

// INF-64 piece 3 / INF-80: a supplied version reaches TestFlight only after the
// phone gates; bad inputs, unreadable Apple state and failed uploads never mean delivery.
const releaseEnv = {
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/main",
  GITHUB_SHA: "54d835d17f2baa056c3899f7ad93f20e96756b1a",
  GITHUB_RUN_NUMBER: "42",
  GITHUB_RUN_ATTEMPT: "1",
  PHONE_VERSION: "0.1.0",
};
const app = {
  type: "apps",
  id: "1234567890",
  attributes: { name: "Infinitary", bundleId: PHONE.bundle },
};
const bundle = { type: "bundleIds", id: "AB123CDE45", attributes: { identifier: PHONE.bundle } };
const group = {
  type: "betaGroups",
  id: "group-1",
  attributes: { isInternalGroup: true, hasAccessToAllBuilds: true },
};
const tester = { type: "betaTesters", id: "tester-1", attributes: { state: "ACCEPTED" } };
function readiness(
  overrides: Partial<Record<"apps" | "bundleIds" | "betaGroups" | "betaTesters", unknown[]>> = {},
): AppleRead {
  return async (path) => {
    const kind = path.split("?")[0]?.split("/").at(-1) ?? "";
    const lists = {
      apps: [app],
      bundleIds: [bundle],
      betaGroups: [group],
      betaTesters: [tester],
      ...overrides,
    };
    return { data: lists[kind as keyof typeof lists] as never[] };
  };
}
function buildPage(
  processingState = "VALID",
  internalBuildState = "IN_BETA_TESTING",
  version = releaseEnv.PHONE_VERSION,
  externalBuildState = "READY_FOR_BETA_SUBMISSION",
) {
  return {
    data: [
      {
        type: "builds",
        id: "build-42",
        attributes: {
          version: "42.2",
          uploadedDate: "2026-11-23T03:52:13-08:00",
          processingState,
          expired: false,
        },
        relationships: {
          preReleaseVersion: { data: { type: "preReleaseVersions", id: "pre-1" } },
          buildBetaDetail: { data: { type: "buildBetaDetails", id: "beta-1" } },
        },
      },
    ],
    included: [
      { type: "preReleaseVersions", id: "pre-1", attributes: { version, platform: "IOS" } },
      {
        type: "buildBetaDetails",
        id: "beta-1",
        attributes: { internalBuildState, externalBuildState },
      },
    ],
  };
}

describe("the accepted flat phone icon", () => {
  it("packages a 1024px RGB image with no alpha channel, rather than the padded desktop icon", () => {
    const folder = "ios/Infinitary/InfinitaryApp/Assets.xcassets/AppIcon.appiconset";
    const catalog = JSON.parse(readFileSync(`${folder}/Contents.json`, "utf8"));
    const icon = readFileSync(`${folder}/${catalog.images[0].filename}`);
    expect(icon.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect([icon.readUInt32BE(16), icon.readUInt32BE(20), icon[24], icon[25]]).toEqual([
      1024, 1024, 8, 2,
    ]);
    const compressed: Buffer[] = [];
    for (let offset = 8; offset < icon.length; ) {
      const size = icon.readUInt32BE(offset);
      const kind = icon.subarray(offset + 4, offset + 8).toString();
      expect(kind).not.toBe("tRNS");
      if (kind === "IDAT") compressed.push(icon.subarray(offset + 8, offset + 8 + size));
      offset += size + 12;
    }
    expect(inflateSync(Buffer.concat(compressed))).toHaveLength(1024 * (1 + 1024 * 3));
  });
});

describe("versioned phone delivery", () => {
  it("keeps the requested phone version apart from the Mac version and fixes the build on the first attempt", () => {
    expect(resolveRelease({ ...releaseEnv, GITHUB_RUN_NUMBER: "1" }, 25).build_number).toBe("26.1");
    expect(resolveRelease({ ...releaseEnv, CHECK_BUILD: "25.1" }, 25).build_number).toBe("25.1");
    expect(resolveRelease(releaseEnv)).toEqual({
      version: "0.1.0",
      build_number: "42.1",
      source_commit: releaseEnv.GITHUB_SHA,
      mode: "release",
    });
    expect(
      resolveRelease({ ...releaseEnv, GITHUB_RUN_ATTEMPT: "2", CHECK_BUILD: "41.1" }),
    ).toMatchObject({
      build_number: "41.1",
      mode: "status",
    });
    expect(releaseVersion("12.34.56")).toBe("12.34.56");
    expect(buildNumber("9999.99")).toBe("9999.99");
  });
  it.each([
    "",
    "v1.2.3",
    "1.2",
    "1.2.3-alpha.1",
    "01.2.3",
    "1.2.3\n",
    "1.2.3; echo unsafe",
    "-1.2.3",
  ])("refuses version %j before using release credentials", (value) => {
    expect(() => releaseVersion(value)).toThrow();
  });
  it.each(["0.1", "10000.1", "1.100", "01.1", "1.0", "1.1\n"])(
    "refuses build %j rather than making an invalid Apple build",
    (value) => {
      expect(() => buildNumber(value)).toThrow();
    },
  );
  it("refuses unmerged branches, other events and an unspecified source", () => {
    for (const env of [
      { GITHUB_REF: "refs/heads/topic" },
      { GITHUB_EVENT_NAME: "pull_request" },
      { GITHUB_SHA: "main" },
      { GITHUB_RUN_ATTEMPT: "2" },
    ]) {
      expect(() => resolveRelease({ ...releaseEnv, ...env })).toThrow();
    }
  });
});

describe("Apple readiness and receipt readings", () => {
  it("requires the exact Infinitary record and a populated, automatic internal group", async () => {
    expect(await checkReady(readiness())).toEqual({ app: app.id, readyGroups: 1 });
    await expect(findPhoneApp(readiness({ apps: [] }))).rejects.toThrow("Create the Infinitary");
    await expect(
      findPhoneApp(
        readiness({ apps: [{ ...app, attributes: { ...app.attributes, name: "Other app" } }] }),
      ),
    ).rejects.toThrow("Rename");
    await expect(checkReady(readiness({ bundleIds: [] }))).rejects.toThrow("Register");
    for (const changed of [
      { betaGroups: [{ ...group, attributes: { ...group.attributes, isInternalGroup: false } }] },
      {
        betaGroups: [
          { ...group, attributes: { ...group.attributes, hasAccessToAllBuilds: false } },
        ],
      },
      { betaTesters: [] },
      { betaTesters: [{ ...tester, attributes: { state: "REVOKED" } }] },
    ])
      await expect(checkReady(readiness(changed))).rejects.toThrow("add yourself");
  });
  it("selects exact identifiers from Apple's prefix matches and still refuses missing or ambiguous records", async () => {
    // INF-227 F5: Apple can return extension/development identifiers before the app itself.
    const otherApp = {
      ...app,
      id: "1234567891",
      attributes: { name: "Infinitary Development", bundleId: `${PHONE.bundle}.dev` },
    };
    const otherBundle = {
      ...bundle,
      id: "AB123CDE46",
      attributes: { identifier: `${PHONE.bundle}.dev` },
    };
    expect(
      await checkReady(readiness({ apps: [otherApp, app], bundleIds: [otherBundle, bundle] })),
    ).toEqual({ app: app.id, readyGroups: 1 });
    await expect(findPhoneApp(readiness({ apps: [otherApp] }))).rejects.toThrow(
      "Create the Infinitary",
    );
    await expect(checkReady(readiness({ bundleIds: [otherBundle] }))).rejects.toThrow("Register");
    await expect(
      findPhoneApp(readiness({ apps: [app, { ...app, id: otherApp.id }] })),
    ).rejects.toThrow("Create the Infinitary");
    await expect(
      checkReady(readiness({ bundleIds: [bundle, { ...bundle, id: otherBundle.id }] })),
    ).rejects.toThrow("Register");
  });
  // Apple: https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/
  // Invitation email waits for a build. Requiring acceptance here deadlocks a first delivery.
  it.each(["NOT_INVITED", "INVITED", "ACCEPTED", "INSTALLED"])(
    "allows the first upload with a configured tester in state %s",
    async (state) => {
      const ready = await checkReady(
        readiness({ betaTesters: [{ ...tester, attributes: { state } }] }),
      );
      expect(ready.readyGroups).toBe(1);
    },
  );
  it("reads subsequent tester pages instead of treating the first invitation as the whole group", async () => {
    const base = readiness();
    const read: AppleRead = (path) => {
      if (path.includes("betaTesters"))
        return Promise.resolve({
          data: [],
          links: { next: "https://api.appstoreconnect.apple.com/v1/testers-page-two" },
        });
      if (path.includes("testers-page-two")) return Promise.resolve({ data: [tester] });
      return base(path);
    };
    expect((await checkReady(read)).readyGroups).toBe(1);
  });
  it("waits for the exact version and build to reach internal testing, not just upload or processing", async () => {
    const pages = [
      { data: [] },
      buildPage("PROCESSING"),
      buildPage("VALID", "READY_FOR_BETA_TESTING"),
      buildPage(),
    ];
    const reads: string[] = [];
    let pauses = 0;
    const result = await waitForBuild(
      async (path) => {
        reads.push(path);
        const page = pages.shift();
        if (!page) throw new Error("Unexpected extra Apple read");
        return page;
      },
      app.id,
      "0.1.0",
      "42.2",
      async () => {
        pauses++;
      },
      4,
    );
    expect(result.state).toBe("ready");
    expect(pauses).toBe(3);
    expect(
      reads.every(
        (path) => path.includes("filter[app]=1234567890") && path.includes("filter[version]=42.2"),
      ),
    ).toBe(true);
    expect(
      (
        await readBuild(
          async () => buildPage("VALID", "IN_BETA_TESTING", "0.2.0"),
          app.id,
          "0.1.0",
          "42.2",
        )
      ).state,
    ).not.toBe("ready");
  });
  it("keeps uncertain upload outcomes distinct from failure and refuses unknown or rejected Apple states", async () => {
    await expect(
      waitForBuild(
        async () => ({ data: [] }),
        app.id,
        "0.1.0",
        "42.2",
        async () => {},
        1,
      ),
    ).rejects.toThrow("check_build 42.2");
    for (const page of [
      buildPage("FAILED"),
      buildPage("INVALID"),
      buildPage("SURPRISE"),
      buildPage("VALID", "MISSING_EXPORT_COMPLIANCE"),
      buildPage("VALID", "SURPRISE"),
    ]) {
      await expect(readBuild(async () => page, app.id, "0.1.0", "42.2")).rejects.toThrow();
    }
    const incomplete = buildPage();
    incomplete.included = [];
    await expect(readBuild(async () => incomplete, app.id, "0.1.0", "42.2")).rejects.toThrow(
      "version identity",
    );
    const expired = buildPage();
    const first = expired.data[0];
    if (!first) throw new Error("Missing build fixture");
    first.attributes.expired = true;
    await expect(readBuild(async () => expired, app.id, "0.1.0", "42.2")).rejects.toThrow(
      "expired",
    );
  });
  it("signs bounded, read-only Apple requests without disclosing the key or following another host", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const env = {
      APP_STORE_CONNECT_KEY_ID: "A1B2C3D4E5",
      APP_STORE_CONNECT_ISSUER_ID: "11111111-2222-3333-4444-555555555555",
      APP_STORE_CONNECT_API_KEY: Buffer.from(
        privateKey.export({ format: "pem", type: "pkcs8" }),
      ).toString("base64"),
    };
    let calls = 0;
    const read = appleReader(env, (async (input, init) => {
      calls++;
      expect(String(input)).toBe("https://api.appstoreconnect.apple.com/v1/apps");
      expect(init?.method).toBe("GET");
      expect(init?.redirect).toBe("error");
      const bearer = new Headers(init?.headers).get("Authorization") ?? "";
      const [header, payload, signature] = bearer.slice("Bearer ".length).split(".");
      expect(
        verify(
          "sha256",
          Buffer.from(`${header}.${payload}`),
          { key: publicKey, dsaEncoding: "ieee-p1363" },
          Buffer.from(signature ?? "", "base64url"),
        ),
      ).toBe(true);
      const claims = JSON.parse(Buffer.from(payload ?? "", "base64url").toString());
      // Apple's ordinary API-token lifetime limit, not our chosen shorter lifetime.
      expect(claims.exp).toBeGreaterThan(claims.iat);
      expect(claims.exp - claims.iat).toBeLessThanOrEqual(20 * 60);
      expect(claims.aud).toBe("appstoreconnect-v1");
      return new Response(JSON.stringify({ data: [app] }));
    }) as typeof fetch);
    expect((await read("/v1/apps")).data).toEqual([app]);
    await expect(read("https://another.example/v1/apps")).rejects.toThrow("pagination");
    expect(calls).toBe(1);
    expect(() => appleCredentials({ ...env, APP_STORE_CONNECT_API_KEY: "not a key" })).toThrow(
      "base64-encoded",
    );
    const refused = appleReader(
      env,
      (async () =>
        new Response("a server error containing private details", { status: 403 })) as typeof fetch,
    );
    await expect(refused("/v1/apps")).rejects.toThrow("HTTP 403");
  });
});

// INF-1784: the captain asked that each build join the external TestFlight group
// with no manual step, and that the run say the group's review state.
const external = {
  type: "betaGroups",
  id: "external-1",
  attributes: { name: "Alpha testers", isInternalGroup: false, hasAccessToAllBuilds: false },
};
const olderBuild = {
  type: "builds",
  id: "build-41",
  attributes: { version: "41.1", uploadedDate: "2026-11-22T13:17:58-08:00" },
};
/** Apple as the external step reads it: each reading of the build takes the next state, the last repeating. */
function externalApple(states: string[], newest: unknown, groups: unknown[] = [group, external]) {
  const writes: [string, unknown][] = [];
  let reading = 0;
  const read: AppleRead = async (path) => {
    if (path.includes("/betaGroups?")) return { data: groups as never[] };
    if (path.includes("filter[betaGroups]=")) {
      expect(path).toContain(`filter[betaGroups]=${external.id}`);
      return { data: (newest ? [newest] : []) as never[] };
    }
    const state = states[Math.min(reading++, states.length - 1)];
    return buildPage("VALID", "IN_BETA_TESTING", "0.1.0", state);
  };
  const write: AppleWrite = async (path, body) => {
    writes.push([path, body]);
  };
  return { read, write, writes };
}
const share = (apple: ReturnType<typeof externalApple>, pause = async () => {}) =>
  shareExternally(apple.read, apple.write, app.id, "0.1.0", "42.2", pause, 3);

describe("external TestFlight testing", () => {
  it("adds the confirmed build to the external group, submits it for Beta App Review and says its review state", async () => {
    const apple = externalApple(
      ["READY_FOR_BETA_SUBMISSION", "READY_FOR_BETA_SUBMISSION", "WAITING_FOR_BETA_REVIEW"],
      olderBuild,
    );
    expect(await share(apple)).toEqual([
      'Added to the external group "Alpha testers".',
      "Submitted it for Beta App Review.",
      "Review state: waiting for Beta App Review.",
    ]);
    // The internal group gets builds by itself; only the external group is written.
    expect(apple.writes).toEqual([
      [
        "/v1/betaGroups/external-1/relationships/builds",
        { data: [{ type: "builds", id: "build-42" }] },
      ],
      [
        "/v1/betaAppReviewSubmissions",
        {
          data: {
            type: "betaAppReviewSubmissions",
            relationships: { build: { data: { type: "builds", id: "build-42" } } },
          },
        },
      ],
    ]);
  });
  it("waits while Apple still prepares the build for external testing before submitting it", async () => {
    let pauses = 0;
    const apple = externalApple(
      ["NOT_APPLICABLE", "PROCESSING", "READY_FOR_BETA_SUBMISSION", "IN_BETA_REVIEW"],
      undefined,
    );
    const lines = await share(apple, async () => {
      pauses++;
    });
    expect(pauses).toBe(1);
    expect(lines.at(-1)).toBe("Review state: in Beta App Review.");
    expect(apple.writes.map(([path]) => path)).toEqual([
      "/v1/betaGroups/external-1/relationships/builds",
      "/v1/betaAppReviewSubmissions",
    ]);
  });
  it("adds nothing on a repeat and keeps an older build out of a group that has a newer one", async () => {
    const repeat = externalApple(["WAITING_FOR_BETA_REVIEW"], buildPage().data[0]);
    expect(await share(repeat)).toEqual([
      'Already in the external group "Alpha testers".',
      "Review state: waiting for Beta App Review.",
    ]);
    const newer = {
      type: "builds",
      id: "build-43",
      attributes: { version: "43.1", uploadedDate: "2026-11-24T09:00:00-08:00" },
    };
    const behind = externalApple(["READY_FOR_BETA_SUBMISSION"], newer);
    expect(await share(behind)).toEqual([
      'Left out of the external group "Alpha testers", which has the newer build 43.1.',
    ]);
    expect([...repeat.writes, ...behind.writes]).toEqual([]);
  });
  it("writes nothing when the app has no external group", async () => {
    const apple = externalApple(["NOT_APPLICABLE"], undefined, [group]);
    expect(await share(apple)).toEqual([
      "Infinitary has no external TestFlight group, so this build went to internal testers only.",
    ]);
    expect(apple.writes).toEqual([]);
  });
  it("fails on a rejected, unexpected or unconfirmed build, and a refusal says what Apple already took", async () => {
    await expect(share(externalApple(["BETA_REJECTED"], buildPage().data[0]))).rejects.toThrow(
      "Beta App Review rejected this build",
    );
    await expect(share(externalApple(["SURPRISE"], buildPage().data[0]))).rejects.toThrow(
      "unexpected external-testing state (SURPRISE)",
    );
    const unconfirmed = externalApple(["READY_FOR_BETA_SUBMISSION"], undefined);
    const processing: AppleRead = (path) =>
      path.includes("filter[version]=")
        ? Promise.resolve(buildPage("VALID", "PROCESSING"))
        : unconfirmed.read(path);
    await expect(
      shareExternally(processing, unconfirmed.write, app.id, "0.1.0", "42.2"),
    ).rejects.toThrow("does not join external testing yet");
    expect(unconfirmed.writes).toEqual([]);
    const refused = externalApple(["READY_FOR_BETA_SUBMISSION"], olderBuild);
    const write: AppleWrite = async (path, body) => {
      await refused.write(path, body);
      if (path === "/v1/betaAppReviewSubmissions") throw new Error("App Store Connect refused.");
    };
    await expect(
      shareExternally(refused.read, write, app.id, "0.1.0", "42.2", async () => {}, 1),
    ).rejects.toThrow('Added to the external group "Alpha testers". App Store Connect refused.');
  });
  it("sends only the two external-testing writes as signed POSTs and names Apple's error codes without its prose", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const env = {
      APP_STORE_CONNECT_KEY_ID: "A1B2C3D4E5",
      APP_STORE_CONNECT_ISSUER_ID: "11111111-2222-3333-4444-555555555555",
      APP_STORE_CONNECT_API_KEY: Buffer.from(
        privateKey.export({ format: "pem", type: "pkcs8" }),
      ).toString("base64"),
    };
    const sent: { url: string; method?: string; body?: unknown }[] = [];
    let answer = new Response(null, { status: 204 });
    const write = appleWriter(env, (async (input, init) => {
      sent.push({ url: String(input), method: init?.method, body: JSON.parse(String(init?.body)) });
      expect(init?.redirect).toBe("error");
      const bearer = new Headers(init?.headers).get("Authorization") ?? "";
      const [header, payload, signature] = bearer.slice("Bearer ".length).split(".");
      expect(
        verify(
          "sha256",
          Buffer.from(`${header}.${payload}`),
          { key: publicKey, dsaEncoding: "ieee-p1363" },
          Buffer.from(signature ?? "", "base64url"),
        ),
      ).toBe(true);
      return answer;
    }) as typeof fetch);
    const join = { data: [{ type: "builds", id: "build-42" }] };
    await write("/v1/betaGroups/external-1/relationships/builds", join);
    expect(sent).toEqual([
      {
        url: "https://api.appstoreconnect.apple.com/v1/betaGroups/external-1/relationships/builds",
        method: "POST",
        body: join,
      },
    ]);
    for (const path of [
      "/v1/apps/1234567890",
      "/v1/betaGroups/external-1",
      "https://another.example/v1/betaAppReviewSubmissions",
    ])
      await expect(write(path, {})).rejects.toThrow("only add a build to external testing");
    expect(sent).toHaveLength(1);
    // A submission answers 201; Apple's 204 is the group's answer, not the submission's.
    await expect(write("/v1/betaAppReviewSubmissions", {})).rejects.toThrow("HTTP 204");
    answer = new Response(
      JSON.stringify({
        errors: [
          {
            status: "422",
            code: "ENTITY_UNPROCESSABLE.BETA_CONTRACT_MISSING",
            title: "The request entity is not processable.",
            detail: "Beta contract is missing for the app.",
          },
        ],
      }),
      { status: 422 },
    );
    const refusal = write("/v1/betaAppReviewSubmissions", {});
    await expect(refusal).rejects.toThrow("HTTP 422, ENTITY_UNPROCESSABLE.BETA_CONTRACT_MISSING");
    await expect(refusal).rejects.not.toThrow("Beta contract is missing");
    const lost = appleWriter(env, (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch);
    await expect(lost("/v1/betaAppReviewSubmissions", {})).rejects.toThrow("is not known");
  });
});

// Workflow expressions are exercised with the same reader as the release contracts.
const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve("electron-builder/package.json"))("js-yaml");
const workflow = yaml.load(readFileSync(".github/workflows/ios-release.yml", "utf8"));
function eligible(
  expression: string | undefined,
  contexts: Record<string, unknown>,
  success = true,
  cancelled = false,
) {
  const status = { success, cancelled, failure: !success, always: true };
  const functions = Object.entries(status).map(([name, value]) => ({
    name,
    minArgs: 0,
    maxArgs: 0,
    call: () => new data.BooleanData(value),
  }));
  // GitHub inserts success() unless a condition names a status function.
  const raw = (expression ?? "success()").replace(/^\$\{\{\s*|\s*\}\}$/g, "");
  const condition = /\b(success|failure|cancelled|always)\(/.test(raw)
    ? raw
    : `success() && (${raw})`;
  const ast = new Parser(
    new Lexer(condition).lex().tokens,
    Object.keys(contexts),
    functions,
  ).parse();
  return (
    new Evaluator(
      ast,
      JSON.parse(JSON.stringify(contexts), data.reviver),
      new Map(functions.map((fn) => [fn.name, fn])),
    )
      .evaluate()
      .coerceString() === "true"
  );
}

describe("the dispatched workflow's gate", () => {
  it("runs no host signing after either unsigned device fails or is cancelled (INF-2202)", () => {
    const job = workflow.jobs.testflight;
    expect(job.needs).toEqual(["resolve", "phone"]);
    const upload = job.steps.find((step: { id?: string }) => step.id === "upload");
    const executeGate = (phone: string, failed?: string) => {
      const needs = {
        resolve: { result: "success", outputs: { mode: "release" } },
        phone: { result: phone },
      };
      if (
        !eligible(
          job.if,
          { needs },
          job.needs.every((id: keyof typeof needs) => needs[id].result === "success"),
        )
      )
        return [];
      const ran: string[] = [];
      const steps: Record<string, { outcome: string }> = {};
      let success = true;
      for (const step of job.steps.filter((item: { id?: string }) => item.id)) {
        if (!eligible(step.if, { steps }, success)) {
          steps[step.id] = { outcome: "skipped" };
          continue;
        }
        ran.push(step.id);
        const outcome = step.id === failed ? "failure" : "success";
        steps[step.id] = { outcome };
        if (outcome === "failure" && !step["continue-on-error"]) success = false;
      }
      return ran;
    };
    expect(executeGate("success")).toEqual(["release_request", "upload"]);
    // Either device fails the combined phone job; no failed, skipped, pending or cancelled check signs.
    for (const result of ["failure", "cancelled", "skipped", "pending"])
      expect(executeGate(result)).toEqual([]);
    expect(executeGate("success", "release_request")).toEqual(["release_request"]);
    const setup = job.steps.findIndex((step: { uses?: string }) =>
      step.uses?.startsWith("actions/setup-node@"),
    );
    const guard = job.steps.findIndex((step: { id?: string }) => step.id === "release_request");
    expect(guard).toBe(setup + 1);
    expect(job.steps[guard].run).toBe(
      workflow.jobs.resolve.steps.find((step: { id?: string }) => step.id === "resolve").run,
    );
    expect(job["continue-on-error"]).toBeUndefined();
    expect(upload["continue-on-error"]).toBeUndefined();
  });
  it("checks the same resolved source in the unsigned workflow without passing signing access (INF-2202)", () => {
    const call = workflow.jobs.phone;
    expect(call.needs).toEqual(["resolve", "preflight"]);
    expect(workflow.jobs.resolve.environment).toBeUndefined();
    expect(workflow.jobs.preflight.environment).toBe("ios-release");
    expect(workflow.jobs.preflight.needs).toBe("resolve");
    expect(call.uses).toBe("./.github/workflows/phone.yml");
    expect(call.secrets).toBeUndefined();
    expect(call.environment).toBeUndefined();
    expect(call.permissions).toEqual({ contents: "read", actions: "read" });
    const phone = yaml.load(readFileSync(call.uses, "utf8"));
    // A real merged source; a later main ref must not change the checked or signed tree.
    const source = "3835224557b6764d4455b13c1cee359fbb09b5f1";
    const needs = {
      resolve: { result: "success", outputs: { mode: "release", source_commit: source } },
    };
    // INF-4241 piece 8: one call with the resolved source and no device, so phone.yml's one job checks every device.
    const inputs = Object.fromEntries(
      Object.entries(call.with).map(([key, value]) => [
        key,
        String(value).includes("${{") ? workflowValue(String(value), { needs }) : value,
      ]),
    );
    expect(call.strategy).toBeUndefined();
    // INF-2410's scheme A: its jobs' names lead with the release's trigger.
    // INF-7079's fix 4: release asks for the release phone queue (tests/phone-ci.test.ts owns where it lands).
    expect(inputs).toEqual({
      trigger: "Requested TestFlight",
      source_commit: source,
      release: true,
    });
    expect(phone.on.workflow_call.inputs.source_commit.type).toBe("string");
    expect(phone.on.workflow_call.inputs.device).toMatchObject({ type: "string", default: "" });
    const contexts = {
      inputs,
      needs: {},
      github: { sha: source, event_name: "workflow_dispatch", ref: "refs/heads/main" },
      env: {},
      steps: {},
      // The called workflow's one job of every device for this call (INF-4241 piece 8).
      matrix: (
        workflowValue(phone.jobs["native-phone"].strategy.matrix.include, {
          inputs,
          needs: {},
        }) as Record<string, string>[]
      )[0],
    };
    for (const id of ["native-phone"])
      for (const step of phone.jobs[id].steps.filter((step: { uses?: string }) =>
        step.uses?.startsWith("actions/checkout@"),
      ))
        expect(workflowString(step.with.ref, contexts)).toBe(source);
    for (const step of workflow.jobs.testflight.steps.filter((step: { uses?: string }) =>
      step.uses?.startsWith("actions/checkout@"),
    ))
      expect(workflowString(step.with.ref, { needs })).toBe(source);
    const native = phone.jobs["native-phone"];
    expect(eligible(native.if, contexts)).toBe(true);
    // The call chooses no parts and deals no jobs.
    expect(contexts.matrix).toEqual({ device: "every", key: "every" });
    const selection = phone.jobs.request.steps.find(
      (step: { id?: string }) => step.id === "request-select",
    );
    expect(eligible(selection.if, contexts)).toBe(false);
    const scope = native.steps.find((step: { id?: string }) => step.id === "scope");
    expect(workflowValue(scope.env.GATE, contexts)).toBe(true);
    const gate = native.steps.find((step: { id?: string }) => step.id === "both");
    expect(
      eligible(gate.if, { ...contexts, steps: { scope: { outputs: { gate: "true" } } } }),
    ).toBe(true);
    expect(workflowString(gate.env.PHONE_PLAN, contexts)).toBe("");
    expect(workflowString(gate.env.INFINITARY_PHONE_STOP_EARLY, contexts)).toBe("0");
    expect(
      workflowValue(workflow.jobs.testflight["runs-on"], {
        vars: { MAC_QUEUES: '{"testflight":"mini-mac-testflight","phone":"mini-mac-phone"}' },
      }),
    ).toBe("mini-mac-testflight");
  });
  it("makes a status request read-only, including when the Mac job was skipped", () => {
    const needs = {
      resolve: { result: "success", outputs: { mode: "status" } },
      testflight: { result: "skipped" },
      phone: { result: "skipped" },
    };
    expect(eligible(workflow.jobs.testflight.if, { needs })).toBe(false);
    expect(eligible(workflow.jobs.phone.if, { needs })).toBe(false);
    expect(eligible(workflow.jobs.availability.if, { needs }, false)).toBe(true);
    needs.resolve.outputs.mode = "release";
    needs.testflight.result = "failure";
    expect(eligible(workflow.jobs.availability.if, { needs }, false)).toBe(false);
    needs.testflight.result = "success";
    expect(eligible(workflow.jobs.availability.if, { needs })).toBe(true);
  });
  it("adds the build to external testing only after Apple confirmed availability, and holds up nothing (INF-1784)", () => {
    const job = workflow.jobs.external;
    expect(job.needs).toEqual(["resolve", "availability"]);
    expect(job.environment).toBe("ios-release");
    const step = job.steps.find((item: { run?: string }) => item.run?.includes("phone-release.ts"));
    expect(step.run).toBe("node scripts/phone-release.ts external");
    // The release's own build, so a rerun of this job checks it rather than numbering another.
    expect(
      workflowString(step.env.CHECK_BUILD, {
        needs: { resolve: { outputs: { build_number: "42.1" } } },
      }),
    ).toBe("42.1");
    // A release, and a status request whose skipped Mac job leaves success() false.
    for (const [mode, upstream] of [
      ["release", true],
      ["status", false],
    ] as const) {
      const needs = (availability: string) => ({
        resolve: { result: "success", outputs: { mode } },
        availability: { result: availability },
      });
      expect(eligible(job.if, { needs: needs("success") }, upstream)).toBe(true);
      for (const result of ["failure", "skipped", "cancelled"])
        expect(eligible(job.if, { needs: needs(result) }, false)).toBe(false);
      expect(eligible(job.if, { needs: needs("success") }, upstream, true)).toBe(false);
    }
    // The alpha's phone order reads the availability job, so nothing waits on this one.
    expect(
      Object.entries(workflow.jobs)
        .filter(([, other]) => [(other as { needs?: unknown }).needs].flat().includes("external"))
        .map(([id]) => id),
    ).toEqual([]);
  });
});

// INF-7716's plan, part 4: the release tags the source of a build Apple confirmed as
// phone-v<version>, so work can wait on a phone tag, and the token writes nothing else.
describe("the TestFlight tag", () => {
  it("runs only for a release whose availability passed, and is the one job that may write", () => {
    const job = workflow.jobs.tag;
    expect(job.needs).toEqual(["resolve", "availability"]);
    expect(job.permissions).toEqual({ contents: "write" });
    expect(job.environment).toBeUndefined();
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(
      Object.entries(workflow.jobs)
        .filter(([, other]) =>
          Object.values((other as { permissions?: object }).permissions ?? {}).includes("write"),
        )
        .map(([id]) => id),
    ).toEqual(["tag"]);
    const needs = (mode: string, availability: string) => ({
      resolve: { result: "success", outputs: { mode } },
      availability: { result: availability },
    });
    expect(eligible(job.if, { needs: needs("release", "success") })).toBe(true);
    // A status request's skipped Mac job leaves success() false, and its source is not the build's.
    expect(eligible(job.if, { needs: needs("status", "success") }, false)).toBe(false);
    for (const result of ["failure", "skipped", "cancelled"])
      expect(eligible(job.if, { needs: needs("release", result) }, false)).toBe(false);
    expect(eligible(job.if, { needs: needs("release", "success") }, true, true)).toBe(false);
    const step = job.steps.find((item: { run?: string }) => item.run?.includes("phone-release.ts"));
    expect(step.run).toBe("node scripts/phone-release.ts tag");
    const resolved = { resolve: { outputs: { version: "0.24.0", source_commit: tagSource } } };
    expect(workflowString(step.env.PHONE_VERSION, { needs: resolved })).toBe("0.24.0");
    expect(workflowString(step.env.SOURCE_COMMIT, { needs: resolved })).toBe(tagSource);
  });

  it("creates only refs/tags/phone-v<version> at the source commit", async () => {
    const { request, calls } = github([[201, {}]]);
    await expect(tagRelease(tagEnv, request)).resolves.toBe(
      `Tagged ${tagSource} as phone-v0.24.0.`,
    );
    expect(calls).toEqual([
      {
        method: "POST",
        url: "https://api.github.com/repos/infinitary-labs/infinitary-apps/git/refs",
        body: { ref: "refs/tags/phone-v0.24.0", sha: tagSource },
      },
    ]);
  });

  it("passes when the tag already names the same commit", async () => {
    const same = github([
      [422, {}],
      [200, { object: { type: "commit", sha: tagSource } }],
    ]);
    await expect(tagRelease(tagEnv, same.request)).resolves.toBe(
      `phone-v0.24.0 already names ${tagSource}.`,
    );
    expect(same.calls.map((call) => call.method)).toEqual(["POST", "GET"]);
  });

  // A version rebuilt from a later main, as 0.28.0's build 66.1 was after build 62.1,
  // passes and leaves the tag at the first build's commit (docs/ios.md, "The phone's tag").
  it("passes a rebuild from a later main and leaves the first build's tag where it is", async () => {
    const rebuild = { ...tagEnv, PHONE_VERSION: "0.28.0", SOURCE_COMMIT: rebuildSource };
    const later = github([
      [422, {}],
      [200, { object: { type: "commit", sha: firstBuildSource } }],
      [200, { status: "ahead", ahead_by: 315, behind_by: 0 }],
    ]);
    const passed = await tagRelease(rebuild, later.request);
    expect(passed).toContain(`phone-v0.28.0 stays at ${firstBuildSource}`);
    expect(passed).toContain(rebuildSource);
    expect(later.calls.map(({ method, url }) => [method, url])).toEqual([
      ["POST", "https://api.github.com/repos/infinitary-labs/infinitary-apps/git/refs"],
      [
        "GET",
        "https://api.github.com/repos/infinitary-labs/infinitary-apps/git/ref/tags/phone-v0.28.0",
      ],
      [
        "GET",
        `https://api.github.com/repos/infinitary-labs/infinitary-apps/compare/${firstBuildSource}...${rebuildSource}?per_page=1`,
      ],
    ]);
    // Two builds of one version whose tag jobs finish out of order: the later source holds the earlier.
    const earlier = github([
      [422, {}],
      [200, { object: { type: "commit", sha: rebuildSource } }],
      [200, { status: "behind", ahead_by: 0, behind_by: 315 }],
    ]);
    await expect(
      tagRelease({ ...rebuild, SOURCE_COMMIT: firstBuildSource }, earlier.request),
    ).resolves.toContain(`phone-v0.28.0 stays at ${rebuildSource}`);
  });

  it("fails naming both when the tag names a commit on another line of history, or no commit", async () => {
    const offMain = { ...tagEnv, PHONE_VERSION: "0.28.0", SOURCE_COMMIT: earlierSource };
    const diverged = github([
      [422, {}],
      [200, { object: { type: "commit", sha: firstBuildSource } }],
      [200, { status: "diverged", ahead_by: 3, behind_by: 832 }],
    ]);
    const refusal = tagRelease(offMain, diverged.request);
    await expect(refusal).rejects.toThrow(firstBuildSource);
    await expect(refusal).rejects.toThrow(earlierSource);
    await expect(refusal).rejects.toThrow("diverged");
    const annotated = github([
      [422, {}],
      [200, { object: { type: "tag", sha: annotatedTag } }],
    ]);
    await expect(tagRelease(tagEnv, annotated.request)).rejects.toThrow(
      `tag ${annotatedTag}, not a commit`,
    );
    expect(annotated.calls).toHaveLength(2);
    const unread = github([
      [422, {}],
      [200, { object: { type: "commit", sha: firstBuildSource } }],
      [404, {}],
    ]);
    await expect(tagRelease(offMain, unread.request)).rejects.toThrow("answered HTTP 404");
    // A refused name that left no tag is not taken for an existing one.
    const refused = github([
      [422, {}],
      [404, {}],
    ]);
    await expect(tagRelease(tagEnv, refused.request)).rejects.toThrow(
      "reading it answered HTTP 404",
    );
    const denied = github([[403, {}]]);
    await expect(tagRelease(tagEnv, denied.request)).rejects.toThrow("answered HTTP 403");
    expect(denied.calls).toHaveLength(1);
  });

  // Bounded check of the tag rule: whatever GitHub answers, the job's only write creates
  // phone-v<version> at the build's source, so it never moves or deletes a tag, and it passes
  // exactly when the tag is new, names the source, or names a commit on the source's line of history.
  it("only ever creates the tag, and passes exactly when the tag is new or on the source's line", async () => {
    const creates = ["created", "exists", "forbidden", "server error", "lost"] as const;
    const reads = ["source", "first build", "annotated tag", "no sha", "missing", "lost"] as const;
    const compares = [
      "ahead",
      "behind",
      "identical",
      "diverged",
      "unnamed",
      "missing",
      "server error",
      "lost",
    ] as const;
    const answer = {
      created: [201, {}],
      exists: [422, {}],
      forbidden: [403, {}],
      "server error": [500, {}],
      lost: "lost",
      source: [200, { object: { type: "commit", sha: rebuildSource } }],
      "first build": [200, { object: { type: "commit", sha: firstBuildSource } }],
      "annotated tag": [200, { object: { type: "tag", sha: annotatedTag } }],
      "no sha": [200, { object: { type: "commit" } }],
      missing: [404, {}],
      ahead: [200, { status: "ahead", ahead_by: 315, behind_by: 0 }],
      behind: [200, { status: "behind", ahead_by: 0, behind_by: 315 }],
      identical: [200, { status: "identical", ahead_by: 0, behind_by: 0 }],
      diverged: [200, { status: "diverged", ahead_by: 3, behind_by: 832 }],
      unnamed: [200, {}],
    } as const;
    const env = { ...tagEnv, PHONE_VERSION: "0.28.0", SOURCE_COMMIT: rebuildSource };
    let cases = 0;
    for (const create of creates)
      for (const read of reads)
        for (const compare of compares) {
          const { request, calls } = github([answer[create], answer[read], answer[compare]]);
          const passed = await tagRelease(env, request).then(
            () => true,
            () => false,
          );
          const expected =
            create === "created" ||
            (create === "exists" && read === "source") ||
            (create === "exists" &&
              read === "first build" &&
              (compare === "ahead" || compare === "behind" || compare === "identical"));
          const scenario = `${create}, ${read}, ${compare}`;
          expect(passed, scenario).toBe(expected);
          expect(
            calls.filter((call) => call.method !== "GET"),
            scenario,
          ).toEqual([
            {
              method: "POST",
              url: "https://api.github.com/repos/infinitary-labs/infinitary-apps/git/refs",
              body: { ref: "refs/tags/phone-v0.28.0", sha: rebuildSource },
            },
          ]);
          expect(calls[0]?.method, scenario).toBe("POST");
          cases++;
        }
    expect(cases).toBe(240);
  });

  it("writes nothing for a version or source it cannot name exactly", async () => {
    for (const env of [
      { ...tagEnv, PHONE_VERSION: "v0.24.0" },
      { ...tagEnv, SOURCE_COMMIT: "7054356e12" },
    ]) {
      const { request, calls } = github([[201, {}]]);
      await expect(tagRelease(env, request)).rejects.toThrow();
      expect(calls).toEqual([]);
    }
  });
});

// Real commits of this project.
const tagSource = "7054356e12548f935aa11b9c5a81e3c849c52559";
// A change's own commit that main never took: GitHub compares it with firstBuildSource as diverged.
const earlierSource = "d623a92ba591f19989b0364c2ebee17b6399d298";
// phone-v0.28.0 names build 62.1's source; build 66.1 was made 315 commits later on main.
const firstBuildSource = "53709a3c5319b32689d519a593836db5f8b6ba0b";
const rebuildSource = "c24fdfca94444ce2b9bcff6aaa07f3d0a3bce419";
// This project makes no annotated tags; GitHub reads git's own v2.47.0 as this tag object.
const annotatedTag = "4ec4435df758668055cc904ef64c275bc8d1089b";
const tagEnv = {
  PHONE_VERSION: "0.24.0",
  SOURCE_COMMIT: tagSource,
  GITHUB_REPOSITORY: "infinitary-labs/infinitary-apps",
  GITHUB_TOKEN: "test-token",
};
// Each answer is GitHub's status and body, or "lost" for a connection that drops, which fetch throws for.
function github(answers: (readonly [number, unknown] | "lost")[]) {
  const calls: { method: string; url: string; body?: unknown }[] = [];
  const request = (async (url: string, init: RequestInit) => {
    calls.push({
      method: String(init.method),
      url,
      ...(init.body ? { body: JSON.parse(String(init.body)) } : {}),
    });
    const next = answers.shift() ?? [500, {}];
    if (next === "lost") throw new TypeError("fetch failed");
    const [status, json] = next;
    return new Response(JSON.stringify(json), { status });
  }) as unknown as typeof fetch;
  return { request, calls };
}
