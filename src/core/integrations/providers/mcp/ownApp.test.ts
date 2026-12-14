import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { mcpOwnAppReturn } from "@shared/integrations";
import { afterEach, describe, expect, it, vi } from "vitest";
import { claimedPort } from "../../../../../tests/helpers/claimedPort";
import { allowIntegrationReads } from "../../../../../tests/helpers/integrationApprovals";
import { integrationKeys } from "../../../../../tests/helpers/integrationKeys";
import { serveSignInNotes } from "../../../../../tests/helpers/mcpSignInStandIn";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { hostEnv } from "../../../hostEnv";
import { openInMemoryDatabase } from "../../../storage/db";
import { seedTask } from "../../../tasks/seedTask";
import { TaskService } from "../../../tasks/taskService";
import { atUtilityQos } from "../../../utilityQos";
import { IntegrationSettingsStore, IntegrationsService } from "../../index";
import { mcpIntegration } from "./mcpIntegration";
import { exchangeForm, oneHost } from "./ownApp";
import type { McpSavedSignIn } from "./store";

/**
 * A web MCP server whose sign-in lets no app register itself, signed in with
 * an app the person registered there by hand: its ID and secret, the secret
 * kept in Secrets. The stand-in's sign-in has no registration address and
 * knows that one app, which returns to one fixed address.
 */

vi.setConfig({ testTimeout: 10_000 });

vi.mock("../../../utilityQos", async (importOriginal) =>
  (await import("../../../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const task = { kind: "task", taskId: "task-1" } as const;
const APP_ID = "1234567890.0987654321";
const APP_SECRET = "own-app-secret-5f1c9e";
const closing: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

async function ownAppWorld(
  app: {
    secret?: string;
    clientAuth?: "client_secret_basic" | "client_secret_post";
    token?: string;
  } = {},
) {
  const port = await claimedPort();
  const root = scratchDir("mcp-own-app-");
  const secrets = integrationKeys();
  const standIn = await serveSignInNotes("modern", {
    register: false,
    ...(app.clientAuth ? { clientAuth: app.clientAuth } : {}),
    ...(app.token ? { endpoints: { token: app.token } } : {}),
    ownApp: {
      id: APP_ID,
      redirect: mcpOwnAppReturn(port),
      ...(app.secret ? { secret: app.secret } : {}),
    },
  });
  const pages: string[] = [];
  let browsed: Promise<string> | undefined;
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, strict: true });
  seedTask(tasks, { id: task.taskId, title: "Keep the week's notes", status: "idle" });
  let service: IntegrationsService | undefined;
  const binding = mcpIntegration({
    root,
    env: () => hostEnv(),
    belowUi: (file, args) => atUtilityQos(file, args),
    cwd: () => root,
    version: "0.0.0-test",
    changed: () => service?.changed(),
    keys: secrets.keys,
    open: async (page) => {
      pages.push(page);
      browsed = standIn.browse(page);
    },
    ownAppPort: port,
  });
  const integrations = new IntegrationsService({
    bindings: [binding],
    store: new IntegrationSettingsStore(root),
    asks: {
      keep: (taskId, ask) => tasks.delivery.keepWriteAsk(taskId, ask),
      take: (taskId, askId) => tasks.delivery.takeWriteAsk(taskId, askId),
      record: (taskId, askId, outcome) =>
        tasks.delivery.recordWriteAskOutcome(taskId, askId, outcome),
    },
  });
  service = integrations;
  closing.push(
    () => standIn.close(),
    () => {
      db.close();
    },
    () => integrations.dispose(),
  );
  return {
    service: integrations,
    root,
    port,
    secrets,
    standIn,
    pages,
    browsed: () => browsed,
    add: async (typed: { clientId: string; clientSecret?: string }) => {
      const added = await integrations.add(
        "mcp",
        { name: "Notes", runs: standIn.url },
        true,
        undefined,
        typed,
      );
      await browsed;
      return added;
    },
    list: () =>
      integrations.call(task, "Notes", "list_notes", {}, "To perform the task’s requested action."),
    row: () => integrations.view().integrations.find((one) => one.id === "mcp-notes"),
  };
}

describe("an MCP server that signs in only with the person's own app", () => {
  it("signs in with the app's ID alone, returning to the fixed address, with no registration", async () => {
    const world = await ownAppWorld();
    const { view } = await world.add({ clientId: ` ${APP_ID} ` });
    const page = new URL(world.pages[0] ?? "");
    expect(page.searchParams.get("client_id")).toBe(APP_ID);
    expect(page.searchParams.get("redirect_uri")).toBe(`http://localhost:${world.port}/callback`);
    expect(await world.browsed()).toContain("Signed in to Notes.");
    // The only client the sign-in knows is the person's own: nothing registered itself.
    expect([...world.standIn.clients.keys()]).toEqual([APP_ID]);
    expect(view.integrations.find((one) => one.id === "mcp-notes")?.health).toBe("ok");
    const entries = await world.secrets.entries();
    expect(entries.map((entry) => entry.label)).toEqual(["Notes sign-in"]);
    expect(JSON.parse(readFileSync(join(world.root, "mcp-sign-in-apps.json"), "utf8"))).toEqual({
      servers: ["mcp-notes"],
    });
    allowIntegrationReads(world.service);
    expect((await world.list()).refused).toBeUndefined();
  });

  it.each(["client_secret_basic", "client_secret_post"] as const)(
    "keeps the app's secret in Secrets alone and renews with it (%s)",
    async (clientAuth) => {
      const world = await ownAppWorld({ secret: APP_SECRET, clientAuth });
      await world.add({ clientId: APP_ID, clientSecret: APP_SECRET });
      const entries = await world.secrets.entries();
      expect(entries.map((entry) => entry.label).sort()).toEqual([
        "Notes sign-in",
        "Notes sign-in app",
      ]);
      expect(entries.every((entry) => !entry.discoverable)).toBe(true);
      const reads = [
        readFileSync(join(world.root, "mcp.json"), "utf8"),
        readFileSync(join(world.root, "mcp-sign-ins.json"), "utf8"),
        readFileSync(join(world.root, "mcp-sign-in-apps.json"), "utf8"),
        JSON.stringify(world.service.view()),
        JSON.stringify(world.service.show("Notes")),
      ];
      for (const read of reads) expect(read).not.toContain(APP_SECRET);
      // The sign-ins file keeps only fields an earlier build reads, so it still renews this one.
      const saved = JSON.parse(reads[1] ?? "") as { signIns: Record<string, unknown>[] };
      expect(saved.signIns[0]).not.toHaveProperty("ownApp");
      expect(saved.signIns[0]).toMatchObject({ clientId: APP_ID, clientAuth });

      allowIntegrationReads(world.service);
      world.standIn.expireAccess();
      expect((await world.list()).refused).toBeUndefined();
      expect(world.standIn.renewals).toHaveLength(1);
      expect(world.secrets.cards).toEqual([]);
    },
  );

  it.each(["client_secret_basic", "client_secret_post"] as const)(
    "signs in again with the same app, its secret added inside Secrets with no card (%s)",
    async (clientAuth) => {
      const world = await ownAppWorld({ secret: APP_SECRET, clientAuth });
      await world.add({ clientId: APP_ID, clientSecret: APP_SECRET });
      const app = (await world.secrets.entries()).find(
        (entry) => entry.label === "Notes sign-in app",
      );
      world.standIn.signOutThere();
      allowIntegrationReads(world.service);
      expect((await world.list()).refused).toBe("refused");
      expect(world.row()?.health).toBe("needs_reauth");

      const view = await world.service.signInAgain("mcp-notes");
      expect(await world.browsed()).toContain("Signed in to Notes.");
      expect(view.integrations.find((one) => one.id === "mcp-notes")?.health).toBe("ok");
      expect(new URL(world.pages[1] ?? "").searchParams.get("client_id")).toBe(APP_ID);
      // The app's secret keeps its one entry; the lasting key is the new sign-in's.
      const entries = await world.secrets.entries();
      expect(entries).toHaveLength(2);
      expect(entries.find((entry) => entry.label === "Notes sign-in app")?.ref).toBe(app?.ref);
      expect((await world.secrets.keys.view()).history.map((item) => item.reason)).toContain(
        m.integrationsMcpSignInReason({ name: "Notes" }),
      );
      expect(world.secrets.cards).toEqual([]);
      allowIntegrationReads(world.service);
      expect((await world.list()).refused).toBeUndefined();

      await world.service.remove("mcp-notes");
      expect(await world.secrets.entries()).toEqual([]);
      expect(existsSync(join(world.root, "mcp-sign-in-apps.json"))).toBe(false);
    },
  );

  // An app of your own is refused when its token address is on another host
  // than its sign-in page, where the person approves it.
  it("refuses an app of your own whose code and secret would go to another site, before the browser opens", async () => {
    const world = await ownAppWorld({ secret: APP_SECRET, token: "http://localhost:9/token" });
    const page = new URL(world.standIn.issuer).host;
    await expect(world.add({ clientId: APP_ID, clientSecret: APP_SECRET })).rejects.toMatchObject({
      message: m.integrationsMcpOwnAppOtherSite({ name: "Notes", page, token: "localhost:9" }),
    });
    expect(world.pages).toEqual([]);
    expect(world.service.view().integrations).toEqual([]);
    expect(await world.secrets.entries()).toEqual([]);
  });

  it("names the port when the fixed return port is taken", async () => {
    const world = await ownAppWorld();
    const taken: Server = createServer();
    await new Promise<void>((resolve) => taken.listen(world.port, "127.0.0.1", resolve));
    closing.push(() => new Promise<void>((resolve) => taken.close(() => resolve())));
    await expect(world.add({ clientId: APP_ID })).rejects.toThrow(
      `Port ${world.port} on this computer, where Notes's sign-in returns, is in use by another program or sign-in. Close it, then connect again.`,
    );
    expect(world.pages).toEqual([]);
    expect(world.service.view().integrations).toEqual([]);
    expect(await world.secrets.entries()).toEqual([]);
  });
});

/**
 * The rule the Secrets broker's `exchange` keeps (docs/integrations.md, "An
 * app of the person's own"): the kept app secret is added only to a trade of
 * a code for keys for that app and its resource, back to the fixed return
 * address, carrying no field such a trade does not send, and sent only to
 * the token address saved with the sign-in. Every case below: each of the
 * trade's six fields absent, right or wrong, with no, one or another
 * foreign field, for a sign-in with and without a kept secret, sent to the
 * saved token address, the same written another way, or one the server's
 * documents name in its place.
 */
describe("the trade a kept app secret is added to", () => {
  const returnTo = mcpOwnAppReturn(47613);
  const signIn: McpSavedSignIn = {
    id: "mcp-notes",
    issuer: "https://sign-in.example",
    resource: "https://notes.example/",
    token: "https://sign-in.example/token",
    clientId: APP_ID,
    clientAuth: "client_secret_post",
    clientKey: "secret-ref-1",
    signedInAt: 1,
    ownApp: true,
  };
  const fields: [name: string, right: string, wrong: unknown][] = [
    ["grant_type", "authorization_code", "refresh_token"],
    ["code", "code-7f3a", ""],
    ["code_verifier", "verifier-9c1d", 42],
    ["redirect_uri", returnTo, "https://elsewhere.example/callback"],
    ["client_id", APP_ID, "another-app"],
    ["resource", "https://notes.example/", "https://elsewhere.example/"],
  ];
  // Fields that may be left out of a trade; the others must be there and right.
  const optional = new Set(["code_verifier", "client_id", "resource"]);

  // Where the trade is sent: the saved token address, the same written another way, or another.
  const destinations: [to: string, saved: boolean][] = [
    ["https://sign-in.example/token", true],
    ["HTTPS://SIGN-IN.EXAMPLE:443/token", true],
    ["https://elsewhere.example/token", false],
  ];

  it("is added only to a whole trade back to the fixed return address, at the saved token address, for every case", () => {
    let cases = 0;
    let accepted = 0;
    for (let combo = 0; combo < 3 ** fields.length; combo++) {
      for (const foreign of [undefined, ["client_secret", "x"], ["scope", "chat:write"]] as const) {
        for (const kept of [true, false]) {
          for (const [to, saved] of destinations) {
            const sent: Record<string, unknown> = {};
            let whole = kept && foreign === undefined && saved;
            let state = combo;
            for (const [name, right, wrong] of fields) {
              const pick = state % 3;
              state = Math.floor(state / 3);
              if (pick === 1) sent[name] = right;
              if (pick === 2) {
                sent[name] = wrong;
                whole = false;
              }
              if (pick === 0 && !optional.has(name)) whole = false;
            }
            if (foreign) sent[foreign[0]] = foreign[1];
            const form = exchangeForm(
              sent,
              kept ? signIn : { ...signIn, clientKey: undefined },
              returnTo,
              to,
            );
            cases++;
            if (!whole) {
              expect(form, JSON.stringify({ sent, kept, to })).toBeUndefined();
              continue;
            }
            accepted++;
            const { client_id: _id, ...rest } = sent;
            expect(form, JSON.stringify({ sent, to })).toEqual(rest);
          }
        }
      }
    }
    // 3^6 field cases, three foreign-field cases, kept or not, three destinations;
    // 2^3 field cases are whole trades, each at two ways of writing the saved address.
    expect(cases).toBe(729 * 3 * 2 * 3);
    expect(accepted).toBe(16);
  });
});

/**
 * The rule the sign-in keeps for an app of your own (docs/integrations.md,
 * "An app of the person's own"): its code and secret go only to the host of
 * the page the person approves it on, port included. Every ordered pair of
 * the address shapes below, each labelled with the host a browser reads in it.
 */
describe("the hosts an app of your own may sign in across", () => {
  const shapes: [address: string, host: string][] = [
    ["https://slack.com/oauth/v2_user/authorize", "slack.com"],
    ["https://SLACK.COM/api/oauth.v2.user.access", "slack.com"],
    ["https://slack.com:443/api/oauth.v2.user.access", "slack.com"],
    ["https://user:pass@slack.com/api/token", "slack.com"],
    ["https://slack.com:8443/api/token", "slack.com:8443"],
    ["https://api.slack.com/token", "api.slack.com"],
    ["https://slack.com.other.example/token", "slack.com.other.example"],
    ["https://slack.com@other.example/token", "other.example"],
    ["https://other.example/token", "other.example"],
    ["not an address", "none"],
  ];

  it("allows a pair only when both addresses name one host, for every pair", () => {
    let allowed = 0;
    for (const [page, pageHost] of shapes)
      for (const [token, tokenHost] of shapes) {
        const one = pageHost !== "none" && pageHost === tokenHost;
        expect(oneHost(page, token), `${page} -> ${token}`).toBe(one);
        if (one) allowed++;
      }
    // slack.com four ways (16 pairs), other.example two ways (4), three hosts alone (3).
    expect(allowed).toBe(23);
  });
});
