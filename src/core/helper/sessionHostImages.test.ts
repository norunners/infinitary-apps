import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { WorkInvokeChannel } from "@shared/ipc";
import type { QuotaProviderView, QuotaSnapshotView } from "@shared/quota";
import { afterEach, describe, expect, it } from "vitest";
import { codexImageBackend } from "../../../tests/helpers/codexImageBackend";
import { placed, sessionHostHooks, TASK } from "../../../tests/helpers/sessionHostWorld";
import { HomeImages } from "../image/homeImages";
import { PlanRefusals } from "../image/imageService";
import { crewImages } from "../orchestrator/crewImages";
import type { CrewmateSpec } from "../orchestrator/crewSession";
import { catalogRefreshesSettled } from "../pi/modelRuntime";
import type { ModelRuntime } from "../pi/types";
import { answerCall, type CallbackReach, type CallingTask } from "../placed/placedCallbacks";
import type { PlacedSession } from "../placed/placedSession";
import type { SessionBinding } from "../session/session";

/**
 * INF-11689's approved plan, part 1: on a computer that runs work, a
 * crewmate's `generate_image` runs there, beside it, on that computer's own
 * Codex account; the home answers only its Image generation switch and the
 * model, before each call, and books what the picture spent under the task
 * (docs/image-generation.md, "On a computer that runs work"). The home's
 * answers are its real ones (`answerCall` over `crewImages` and
 * `HomeImages`); the Codex backend is a stand-in on this computer.
 */

sessionHostHooks();

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  await catalogRefreshesSettled();
});

/** The app's tray icon: a real 64 x 64 PNG with transparent pixels. */
const SPRITE = readFileSync(join(__dirname, "../../main/assets/trayIcon.png"));
const CODEX_ACCOUNT = { id: "acct-codex", providerId: "openai-codex", enabled: true };
const CHEAPEST = { provider: "openai-codex", id: "gpt-6.1-sol" };

/** That computer's allowance reading for its Codex account, on a Plus plan, as the quota sensor keeps one. */
const PLUS: QuotaSnapshotView = {
  providers: [
    {
      provider: "codex",
      label: "Codex",
      accountId: CODEX_ACCOUNT.id,
      plan: "plus",
      status: "ok",
      stale: false,
      windows: [{ id: "weekly", label: "weekly", percentRemaining: 60 }],
    } as QuotaProviderView,
  ],
} as QuotaSnapshotView;

/** The home: its switch, the computer's accounts as that computer said them, and what it booked. */
function homeSide(
  deviceId: string,
  switchOn: boolean,
  there: { accounts: (typeof CODEX_ACCOUNT)[]; allowance: QuotaSnapshotView } = {
    accounts: [CODEX_ACCOUNT],
    allowance: PLUS,
  },
) {
  const booked: unknown[] = [];
  const images = new HomeImages({
    choice: () => ({ codex: switchOn, grok: switchOn }),
    signIns: (machineId) => (machineId === deviceId ? there : null),
    workComputers: () => [deviceId],
    sessions: {},
    bindAccount: async () => {
      throw new Error("the home binds no account for a picture made on another computer");
    },
    availableModels: () => [{ ...CHEAPEST, slot: "low" }],
    catalog: () => [],
    recordUsage: (input) => booked.push(input),
  });
  // The callbacks a crewmate placed on that computer is opened with.
  const callbacks = crewImages(
    { images, machines: { listsChange: () => true } as never },
    TASK,
    { taskId: TASK, machineId: deviceId, cwd: "/work", model: CHEAPEST } as CrewmateSpec,
    { backend: "pi", accountId: CODEX_ACCOUNT.id, runtime: {} } as unknown as SessionBinding,
  );
  const task: CallingTask = {
    task: TASK,
    deviceId,
    ledger: { begin: () => {} } as unknown as CallingTask["ledger"],
    live: async () => ({ callbacks }) as unknown as PlacedSession,
  };
  const reach = { host: () => undefined } as unknown as CallbackReach;
  const answer = (channel: WorkInvokeChannel) => (request: Record<string, unknown>) =>
    answerCall(reach, task, channel, request);
  return { booked, answer };
}

function filesNamed(dir: string, name: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(name))
    .map((path) => join(dir, path));
}

async function pictureThere(switchOn: boolean) {
  const backend = await codexImageBackend(
    () => ({ kind: "picture", png: SPRITE }),
    (stop) => stops.push(stop),
  );
  const at = await placed({
    images: {
      accounts: async () => [CODEX_ACCOUNT],
      allowance: async () => PLUS,
      refusals: new PlanRefusals(),
    },
    codex: backend.runtime,
  });
  const home = homeSide(at.deviceId, switchOn);
  for (const channel of ["inf:work:image-choice", "inf:work:image-usage"] as const)
    at.home.route(channel, home.answer(channel));
  at.spec.tools = [...at.spec.tools, "generate_image"];
  await at.open();
  const tool = at.opened[0]?.tools?.find((served) => served.name === "generate_image");
  expect(tool).toBeDefined();
  const output = await tool?.run({
    prompt: "A small fox sprite on a transparent background",
    path: "art/fox.png",
    background: "transparent",
  });
  const text = typeof output === "string" ? output : (output as { text: string }).text;
  const asked = () =>
    at.home.effects
      .map((effect) => effect.channel)
      .filter((channel) => channel.startsWith("inf:work:image"));
  return { text, backend, home, asked, dataDir: at.dataDir };
}

describe("a crewmate's generate_image on a computer that runs work", () => {
  it("makes the picture there, asks the home first, and books what it spent at the home", async () => {
    const { text, backend, home, asked, dataDir } = await pictureThere(true);
    expect(text).toMatch(
      /^generate_image made "art\/fox.png" with Codex: 64 x 64 PNG, with transparent pixels\./,
    );
    expect(backend.requests).toHaveLength(1);
    expect(backend.requests[0]?.model).toBe(CHEAPEST.id);
    const written = filesNamed(dataDir, join("art", "fox.png"));
    expect(written).toHaveLength(1);
    expect(readFileSync(written[0] as string).equals(SPRITE)).toBe(true);
    await expect.poll(() => home.booked.length).toBe(1);
    // The stand-in's turn spends 900 in and 60 out, its image tool 70 in and 1400 out.
    expect(home.booked).toEqual([
      expect.objectContaining({
        taskId: TASK,
        accountId: CODEX_ACCOUNT.id,
        model: CHEAPEST,
        usage: expect.objectContaining({ input: 970, output: 1460 }),
      }),
    ]);
    expect(asked()).toEqual(["inf:work:image-choice", "inf:work:image-usage"]);
  });

  it("sends nothing when the home has the switch off", async () => {
    const { text, backend, home, asked } = await pictureThere(false);
    expect(text).toContain("Image generation is off in Settings > Intelligence");
    expect(backend.requests).toEqual([]);
    expect(home.booked).toEqual([]);
    expect(asked()).toEqual(["inf:work:image-choice"]);
  });
});

/**
 * INF-12002's approved plan: a Grok subscription on a computer that runs work
 * makes the picture there too, with the cost xAI reports booked at the home.
 * xAI's images endpoint is a stand-in on this computer that answers as xAI
 * answered a live SuperGrok sign-in on 2026-12-11.
 */
describe("a crewmate's Grok picture on a computer that runs work", () => {
  const JPEG = readFileSync(join(__dirname, "../../../tests/fixtures/viewable/moving-box.jpg"));
  const GROK_ACCOUNT = {
    id: "acct-grok",
    providerId: "xai",
    enabled: true,
    kind: "subscription_oauth" as const,
  };
  /** That computer's Grok meter: 20% of the weekly shared credits used. */
  const CREDITS_LEFT = {
    providers: [
      {
        provider: "grok",
        label: "Grok",
        accountId: GROK_ACCOUNT.id,
        status: "ok",
        stale: false,
        windows: [{ id: "credits", label: "credits", percentRemaining: 80 }],
      } as QuotaProviderView,
    ],
  } as QuotaSnapshotView;

  async function xaiStandIn() {
    const paths: string[] = [];
    const server = createServer((request, response) => {
      request.resume();
      request.on("end", () => {
        paths.push(request.url ?? "");
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            data: [{ b64_json: JPEG.toString("base64"), mime_type: "image/jpeg" }],
            usage: { cost_in_usd_ticks: 400_000_000 },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    stops.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    return { paths, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` };
  }

  it("makes the picture there with that computer's Grok subscription and books its cost at the home", async () => {
    const xai = await xaiStandIn();
    const at = await placed({
      images: {
        accounts: async () => [GROK_ACCOUNT],
        allowance: async () => CREDITS_LEFT,
        refusals: new PlanRefusals(),
        grokUrl: xai.url,
      },
      grok: {
        isUsingOAuth: (provider: string) => provider === "xai",
        getAuth: async () => ({ auth: { apiKey: "xai-oauth-access", headers: {} } }),
      } as unknown as ModelRuntime,
    });
    const home = homeSide(at.deviceId, true, {
      accounts: [GROK_ACCOUNT],
      allowance: CREDITS_LEFT,
    });
    for (const channel of ["inf:work:image-choice", "inf:work:image-usage"] as const)
      at.home.route(channel, home.answer(channel));
    at.spec.tools = [...at.spec.tools, "generate_image"];
    await at.open();
    const tool = at.opened[0]?.tools?.find((served) => served.name === "generate_image");
    expect(tool).toBeDefined();
    const output = await tool?.run({ prompt: "A small fox in snow", path: "art/fox.jpg" });
    const text = typeof output === "string" ? output : (output as { text: string }).text;
    expect(text).toMatch(/^generate_image made "art\/fox.jpg" with Grok: /);
    expect(xai.paths).toEqual(["/v1/images/generations"]);
    const written = filesNamed(at.dataDir, join("art", "fox.jpg"));
    expect(written).toHaveLength(1);
    expect(readFileSync(written[0] as string).equals(JPEG)).toBe(true);
    await expect.poll(() => home.booked.length).toBe(1);
    // xAI reported 400,000,000 ticks of a dollar: $0.04.
    expect(home.booked).toEqual([
      expect.objectContaining({
        taskId: TASK,
        accountId: GROK_ACCOUNT.id,
        model: { provider: "xai", id: "grok-imagine-image-2.0" },
        usage: expect.objectContaining({ cost: 0.04 }),
      }),
    ]);
  });
});
