import { readFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GROK_IMAGE_MODEL, runGrokImage } from "./grokImage";

/**
 * The Grok picture request INF-12002's approved plan names: one request to
 * xAI's images endpoint (edits with references) at low quality and 1k, the
 * size as an aspect ratio, a base64 answer, the account's own subscription
 * sign-in, and the cost xAI reports booked. Checked against a stand-in xAI
 * images endpoint on this computer that answers as xAI answered a live
 * SuperGrok sign-in on 2026-12-11.
 */

const JPEG = readFileSync(join(__dirname, "../../../tests/fixtures/viewable/moving-box.jpg"));

type Seen = { path?: string; headers: IncomingHttpHeaders; body: Record<string, unknown> };

const servers: { close: () => void }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

/** A stand-in xAI images endpoint: records each request and answers with the given status and body. */
async function xai(status: number, answer: unknown) {
  const seen: Seen[] = [];
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => {
      seen.push({
        ...(request.url ? { path: request.url } : {}),
        headers: request.headers,
        body: JSON.parse(text) as Record<string, unknown>,
      });
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(answer));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const port = (server.address() as AddressInfo).port;
  return { seen, url: `http://127.0.0.1:${port}/v1` };
}

/** xAI's answer to one low-quality picture, as the live request read it: 400,000,000 ticks. */
const MADE = {
  data: [{ b64_json: JPEG.toString("base64"), mime_type: "image/jpeg" }],
  usage: { cost_in_usd_ticks: 400_000_000 },
};

/** A Grok sign-in as Pi resolves it: a subscription unless told otherwise. */
function runtime(oauth = true) {
  return {
    isUsingOAuth: (provider: string) => oauth && provider === "xai",
    getAuth: async () => ({ auth: { apiKey: "xai-oauth-access", headers: {} } }),
  } as unknown as Parameters<typeof runGrokImage>[0]["runtime"];
}

const REQUEST = { prompt: "A fox in snow", references: [], size: "1536x1024" as const };

describe("runGrokImage", () => {
  it("asks xAI's generations endpoint for one low-quality 1k picture at the size's aspect ratio", async () => {
    const { seen, url } = await xai(200, MADE);
    const outcome = await runGrokImage({ runtime: runtime(), url }, REQUEST);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.path).toBe("/v1/images/generations");
    expect(seen[0]?.headers.authorization).toBe("Bearer xai-oauth-access");
    expect(seen[0]?.body).toEqual({
      model: GROK_IMAGE_MODEL,
      prompt: "A fox in snow",
      aspect_ratio: "3:2",
      quality: "low",
      resolution: "1k",
      response_format: "b64_json",
      n: 1,
    });
    expect(outcome.picture).toBe(JPEG.toString("base64"));
  });

  it("books the cost xAI reports, in dollars", async () => {
    const { url } = await xai(200, MADE);
    const outcome = await runGrokImage({ runtime: runtime(), url }, REQUEST);
    // 400,000,000 ticks at 10,000,000,000 ticks a dollar.
    expect(outcome.usage).toEqual({ cost: 0.04, costSource: "reported" });
  });

  it("sends reference pictures to the edits endpoint as data addresses, and no aspect ratio for auto", async () => {
    const { seen, url } = await xai(200, MADE);
    const reference = {
      type: "image" as const,
      mimeType: "image/jpeg",
      data: JPEG.toString("base64"),
    };
    await runGrokImage(
      { runtime: runtime(), url },
      { prompt: "The same fox at night", references: [reference, reference], size: "auto" },
    );
    expect(seen[0]?.path).toBe("/v1/images/edits");
    expect(seen[0]?.body.images).toEqual([
      { url: `data:image/jpeg;base64,${JPEG.toString("base64")}`, type: "image_url" },
      { url: `data:image/jpeg;base64,${JPEG.toString("base64")}`, type: "image_url" },
    ]);
    expect(seen[0]?.body).not.toHaveProperty("aspect_ratio");
  });

  it("sends nothing on an API-key sign-in", async () => {
    const { seen, url } = await xai(200, MADE);
    expect(await runGrokImage({ runtime: runtime(false), url }, REQUEST)).toEqual({
      failure: "failed",
    });
    expect(seen).toEqual([]);
  });

  it("reads xAI's refusal for the plan, its limits and a request it cannot make", async () => {
    const answers: [number, string][] = [
      [403, "plan"],
      [429, "limited"],
      [402, "limited"],
      [400, "unsupported"],
      [500, "failed"],
    ];
    for (const [status, failure] of answers) {
      const { url } = await xai(status, { code: "refused", error: "xAI's own words" });
      expect(await runGrokImage({ runtime: runtime(), url }, REQUEST)).toEqual({ failure });
    }
  });

  // Review finding: xAI's answer is read under a picture-sized limit (16 MB).
  it("reads an answer past 16 MB as failed, picture or not", async () => {
    const { url } = await xai(200, { ...MADE, padding: "x".repeat(17 * 1024 * 1024) });
    expect(await runGrokImage({ runtime: runtime(), url }, REQUEST)).toEqual({ failure: "failed" });
  });

  it("calls an answer with no picture no-picture", async () => {
    const { url } = await xai(200, { data: [], usage: { cost_in_usd_ticks: 0 } });
    expect(await runGrokImage({ runtime: runtime(), url }, REQUEST)).toEqual({
      failure: "no-picture",
      usage: { cost: 0, costSource: "reported" },
    });
  });
});
