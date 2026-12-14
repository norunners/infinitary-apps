import { randomUUID } from "node:crypto";
import {
  type AuthProvider,
  type CallToolResult,
  Client,
  extractWWWAuthenticateParams,
  type McpSubscription,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  StreamableHTTPClientTransport,
  type Transport,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import * as m from "@shared/i18n/messages.generated";
import {
  INTEGRATION_KIND_NAMES,
  integrationMcpAddSchema,
  MCP_OWN_APP_PORT,
  mcpOwnAppReturn,
} from "@shared/integrations";
import {
  allowedWords,
  loaderSettings,
  type McpPolicy,
  type McpServerFacts,
  NO_MCP_POLICY,
  serverAllowed,
  toolDenied,
} from "@shared/mcpPolicy";
import { isSlackAddress, SLACK_USER_SCOPES } from "@shared/slack";
import { cutTextEnd } from "@shared/textCut";
import { type HttpCredential, httpSecretBroker } from "../../../secrets/httpBroker";
import { type ProgramStarted, programSecretBroker } from "../../../secrets/programBroker";
import type { UseState } from "../../../secrets/requests";
import {
  type IntegrationBinding,
  type IntegrationCaller,
  type IntegrationConnection,
  type IntegrationLook,
  IntegrationOutcomeUnknown,
  type IntegrationSignInHandle,
} from "../../binding";
import { type HeldReason, serverBlockedWords, toolDeniedWords } from "../../heldWords";
import { type IntegrationKeys, REDACTED } from "../../secrets";
import {
  followsLoopbackRule,
  guardedMcpFetch,
  guardedSignInFetch,
  holdMcpDestination,
  McpAddressError,
  type McpFetch,
  readMcpDestination,
} from "./guardedFetch";
import {
  actionsOf,
  clip,
  clipStart,
  eventsOf,
  listed,
  MCP_READ_RESOURCE,
  MCP_RESOURCE_EVENT,
  resourceAnswer,
  savedLists,
  titleOf,
  toolAnswer,
} from "./mcpActions";
import type { McpIntegrationOptions } from "./mcpIntegrationOptions";
import { addClient, exchangeForm, ownAppOf } from "./ownApp";
import { findProgram } from "./program";
import {
  factsOf,
  type McpRuns,
  McpRunsError,
  parseRuns,
  runsWithKeys,
  STAYS_ON_LINE,
  serverFacts,
} from "./runs";
import {
  expiryOf,
  type McpChallenge,
  McpSignInError,
  SIGN_IN_REQUEST_MS,
  signInToServer,
} from "./signIn";
import { SLACK_ABOUT, slackRateWaits } from "./slack";
import { isSlackEvent, slackApiReach, slackEventLooks } from "./slackEvents";
import { type McpSavedServer, type McpSavedSignIn, McpServerStore, McpSignInStore } from "./store";

/**
 * MCP servers as integrations (docs/integrations.md, "MCP servers"; INF-775
 * piece 2): each server the person adds is one row, reached over the MCP
 * client of the SDK's second version, which speaks both the 2025 protocol
 * and the 2026-07-28 one. A server runs as a program on this computer - a
 * child with the host's environment, below the UI - or answers at an
 * address, reached through the guarded fetch.
 *
 * The server's own list is trusted (the captain's q7): every tool becomes
 * an action, one the server marks read-only `reads` and every other
 * `changes`, and the row shows the list after it connects. A read runs; a
 * change asks the captain on a card, which the service keeps as an ask and
 * runs here once on his click. A server that tells when its resources change
 * has one event, `resource_changed`, which a listening rule looks for.
 *
 * A program starts on its first call, or when a rule listens, and stops
 * when nobody has used it for a while; a server nobody uses is a row, not
 * a process.
 *
 * A NAME=value word before the program is a key, but for PATH, which
 * stays on the line: it goes into Secrets as the server is added, or as an
 * earlier version's line moves, and the line keeps NAME={secret:REF}. Such
 * a program starts inside Secrets, through the broker this binding
 * registers. Putting a key on the line is the captain's consent to the
 * server's use of it, so no start asks (docs/secrets.md, "Programs that
 * keep running").
 *
 * A server at an address that answers its first request asking for a
 * sign-in is signed in to in the person's browser as it is added from
 * Settings (`./signIn.ts`; docs/integrations.md, "MCP servers that sign
 * in"). Its lasting key is kept in Secrets and renewed there through the
 * sign-in broker below, which signing in is the consent for, so no renewal
 * asks; the access key lives only in the app's memory. A refused lasting
 * key, or a server that refuses a key just renewed, turns the row to
 * signed out until the person signs in again.
 */

export {
  actionName,
  MCP_READ_RESOURCE,
  MCP_RESOURCE_EVENT,
  READ_RESOURCE_DESCRIPTION,
} from "./mcpActions";
export type { McpIntegrationOptions } from "./mcpIntegrationOptions";

/** Five minutes unused stops a program; a rule that listens looks every minute, so it stays. */
const IDLE_MS = 5 * 60_000;
/** Changes kept for looks; a look whose cursor is older starts again from now. */
const CHANGES_KEPT = 500;
/** Lines of a failed program's own words shown when it stops before answering. */
const STDERR_LINES = 4;
/** The broker that starts a server with its kept keys, registered once with Secrets. */
const MCP_BROKER = "mcp-server-keys";
/** The longest line `mcp.json` keeps (`store.ts`). */
const RUNS_LENGTH = 2048;
/** The broker that renews and revokes a server's sign-in, registered once with Secrets. */
const SIGN_IN_BROKER = "mcp-sign-in";
/** An access key this close to running out is renewed before a request. */
const RENEW_EARLY_MS = 30_000;
/**
 * The wait for an address's answer to the version probe before it connects
 * the older way. The library's own wait is its 60 s request timeout, which a
 * server whose probe answer carries another id spends in full (#1379).
 */
const PROBE_WAIT_MS = 10_000;
/**
 * The label an address server's answers and event summaries reach agents
 * under: words anyone who can write to that service wrote
 * (docs/integrations.md, "Data from outside"). A program's answers are its
 * own and stay unfenced.
 */
export const MCP_DATA_FENCE = "mcp-data";

/** One attempt's sign-in, made in the browser and not saved yet, with its access key. */
type PendingSignIn = { record: McpSavedSignIn; token: string };

/** A server's program or connection while it runs. */
type Link = {
  client: Client;
  /** A new one each time the server starts, or its change stream drops: a cursor from another missed changes. */
  generation: string;
  seq: number;
  changes: { seq: number; uri: string }[];
  /** The resources it was asked to tell about, for this generation. */
  listening: boolean;
  subscription?: McpSubscription;
  idle?: ReturnType<typeof setTimeout>;
  /** The end of what the program wrote to stderr, for the words when it fails to start. */
  stderr: string;
  closed: boolean;
  /** It reaches Slack's MCP server, whose refusals have words of their own. */
  slack?: true;
};

/** A server could not be reached or started; the message says why in the person's words. */
export class McpConnectError extends Error {}

/** A server's sign-in ended: the person signs in again in Settings. */
export class McpSignedOutError extends McpConnectError {}

export function mcpIntegration(
  options: McpIntegrationOptions,
): IntegrationBinding & { moveKeys: () => Promise<void>; policyChanged: () => Promise<void> } {
  const store = new McpServerStore(options.root);
  const restrict = () => options.restrictLoopback?.() === true;
  const mcpPolicy = (caller?: IntegrationCaller): McpPolicy =>
    options.mcpPolicy?.(caller) ?? NO_MCP_POLICY;
  /**
   * Why the administrator's allowlist refuses a line, in the person's words,
   * or undefined while it allows it: a line setting PATH or a loader
   * variable, or a server no entry of some list names. A line this build
   * cannot read names no server an entry could match, so it is refused too.
   */
  const policyRefusal = (line: string, policy = mcpPolicy()): string | undefined => {
    const lists = policy.allowedMcpServers;
    if (lists === null) return undefined;
    let facts: McpServerFacts | undefined;
    try {
      const runs = parseRuns(line);
      if (runs.kind === "program") {
        const named = loaderSettings([...Object.keys(runs.env), ...Object.keys(runs.keys)]);
        if (named.length > 0) return m.integrationsMcpPolicySetting({ names: named.join(", ") });
      }
      facts = factsOf(runs);
    } catch {
      facts = undefined;
    }
    if (facts && serverAllowed(lists, facts)) return undefined;
    const allowed = allowedWords(lists);
    return allowed.length === 0
      ? m.integrationsMcpPolicyNone()
      : m.integrationsMcpPolicyOnly({ servers: allowed.join(", ") });
  };
  /**
   * What holds a saved server listed and never started: the allowlist that
   * does not name it, or, on this computer, the loopback rule's address.
   */
  const heldByPolicy = (
    server: Pick<McpSavedServer, "runs" | "network">,
  ): HeldReason | undefined => {
    if (policyRefusal(server.runs) !== undefined) return "server-policy";
    if (!restrict() || server.network !== "local") return undefined;
    try {
      const runs = parseRuns(server.runs);
      return runs.kind === "address" && !followsLoopbackRule(new URL(runs.url))
        ? "loopback-policy"
        : undefined;
    } catch {
      return undefined;
    }
  };
  const heldWords = (server: Pick<McpSavedServer, "runs">, held: HeldReason) =>
    held === "server-policy"
      ? (policyRefusal(server.runs) ?? m.integrationsMcpBlockedDetail())
      : m.integrationsMcpLoopbackRule();
  // Undefined when the file is there but not read whole: then no key is
  // forgotten for seeming unnamed.
  const launched = store.read();
  let servers = launched ?? [];
  const links = new Map<string, Promise<Link>>();
  const editing = new Map<string, string>();
  const idleMs = options.idleMs ?? IDLE_MS;
  const probeWaitMs = options.probeWaitMs ?? PROBE_WAIT_MS;
  const now = options.now ?? Date.now;
  const ownAppPort = options.ownAppPort ?? MCP_OWN_APP_PORT;
  const signInStore = new McpSignInStore(options.root);
  // Undefined when the file is there but not a list of sign-ins: then no
  // sign-in is forgotten for seeming to have no server, and a later save
  // leaves that file as it is.
  const launchedSignIns = signInStore.read();
  let signIns = launchedSignIns ?? [];
  let leftUnreadable = false;
  /** A sign-in just made, before its server is saved or it replaces the one before it. */
  const pendingSignIns = new Map<string, McpSavedSignIn>();
  /** Each signed-in server's access key, in the app's memory only. */
  const access = new Map<string, { token: string; expiresAt?: number }>();
  const renewing = new Map<string, Promise<void>>();
  /**
   * Sign-ins just removed or replaced, whose lasting key the broker revokes
   * once more, with the network class their server was added under.
   */
  const forgetting = new Map<
    string,
    { signIn: McpSavedSignIn; name: string; network: NonNullable<McpSavedServer["network"]> }
  >();
  /**
   * Sign-ins again with the person's own app whose code the broker trades
   * for keys, adding the app's secret kept in Secrets: the sign-in it
   * replaces, and the token address the server's documents name now.
   */
  const exchanging = new Map<string, { signIn: McpSavedSignIn; token: string }>();
  /** The network class each sign-in address the broker sends to was reached under. */
  const brokerNetworks = new Map<string, NonNullable<McpSavedServer["network"]>>();
  const slackWaits = slackRateWaits(now);
  /** The address a saved line's address is reached at: Slack's stand-in in a run that names one. */
  const reachOf = (address: string): string =>
    options.slackReach && isSlackAddress(address) ? options.slackReach : address;

  const save = (next: McpSavedServer[]) => {
    store.write(next);
    servers = next;
  };
  const saveSignIns = (next: McpSavedSignIn[]) => {
    signIns = next;
    if (launchedSignIns !== undefined) {
      signInStore.write(signIns);
      return;
    }
    // A sign-in made this run stays in memory. Writing it would replace
    // every record the file held and this start could not see.
    if (!leftUnreadable) {
      leftUnreadable = true;
      console.warn("[integrations] the MCP sign-ins file could not be read; leaving it as it is");
    }
  };
  const signInOf = (id: string): McpSavedSignIn | undefined =>
    pendingSignIns.get(id) ?? signIns.find((entry) => entry.id === id);
  const serverOf = (id: string): McpSavedServer => {
    const server = servers.find((entry) => entry.id === id);
    if (!server) throw new McpConnectError(`No MCP server ${id}.`);
    return server;
  };
  const update = (id: string, patch: Partial<McpSavedServer>) => {
    const before = serverOf(id);
    const after = { ...before, ...patch };
    if (JSON.stringify(after) === JSON.stringify(before)) return;
    save(servers.map((entry) => (entry.id === id ? after : entry)));
    options.changed();
  };

  const hostEnv = (): Record<string, string> => {
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries(options.env()))
      if (value !== undefined) env[name] = value;
    return env;
  };

  /**
   * The program a line names, found here, before it starts below the
   * window: a program that is not there would otherwise fail inside the
   * wrapper that lowers its priority, and the words would name the wrapper.
   */
  const programOf = (runs: Extract<McpRuns, { kind: "program" }>, env: NodeJS.ProcessEnv) => {
    const program = findProgram(runs.command, { cwd: options.cwd(), env });
    if ("opensWithApp" in program)
      throw new McpConnectError(
        m.integrationsMcpWindowsOpensWithApp({ file: program.opensWithApp }),
      );
    if ("missing" in program)
      throw new McpConnectError(`${runs.command} could not be found on this computer.`);
    return program.found;
  };

  const stdioOf = (
    program: { program: string; args: string[]; cwd: string; env: Record<string, string> },
    link: Link,
  ): Transport => {
    const spawn = options.belowUi(program.program, program.args);
    const transport = new StdioClientTransport({
      command: spawn.file,
      args: spawn.args,
      env: program.env,
      cwd: program.cwd,
      stderr: "pipe",
    });
    transport.stderr?.on("data", (chunk: Buffer) => {
      link.stderr = cutTextEnd(`${link.stderr}${chunk.toString("utf8")}`, 2048);
    });
    return transport;
  };

  const transportOf = (
    server: Pick<McpSavedServer, "id" | "runs" | "network">,
    link: Link,
    heard?: (challenge: McpChallenge) => void,
  ): Transport => {
    const runs = parseRuns(server.runs);
    if (runs.kind === "address") {
      const destination = holdMcpDestination(
        reachOf(runs.url),
        server.network ?? "public",
        restrict(),
      );
      const reached = guardedMcpFetch(destination, options.resolve);
      if (isSlackAddress(runs.url)) link.slack = true;
      const guarded = link.slack ? slackWaits.watch(server.id, reached) : reached;
      // Listening for a sign-in's ask sends no key: it is what a server says
      // before anyone has signed in.
      if (heard) {
        const listening: McpFetch = async (url, init) => {
          const response = await guarded(url, init);
          if (response.status === 401) heard(challengeOf(response));
          return response;
        };
        return new StreamableHTTPClientTransport(new URL(destination.baseUrl), {
          fetch: listening,
        });
      }
      return new StreamableHTTPClientTransport(new URL(destination.baseUrl), {
        fetch: guarded,
        ...(signInOf(server.id) ? { authProvider: authOf(server.id) } : {}),
      });
    }
    const env = { ...hostEnv(), ...runs.env };
    return stdioOf(
      { program: programOf(runs, env), args: runs.args, cwd: options.cwd(), env },
      link,
    );
  };

  const newLink = (): Link => {
    const client = new Client(
      { name: "infinitary", version: options.version },
      { versionNegotiation: { mode: "auto" } },
    );
    const link: Link = {
      client,
      generation: randomUUID().slice(0, 8),
      seq: 0,
      changes: [],
      listening: false,
      stderr: "",
      closed: false,
    };
    client.setNotificationHandler("notifications/resources/updated", (notification) => {
      link.seq += 1;
      link.changes.push({ seq: link.seq, uri: notification.params.uri });
      if (link.changes.length > CHANGES_KEPT) link.changes.shift();
    });
    client.onclose = () => {
      link.closed = true;
      clearTimeout(link.idle);
    };
    return link;
  };

  const connectOver = async (
    link: Link,
    transport: () => Transport,
    id?: string,
  ): Promise<Link> => {
    let made: Transport;
    try {
      made = transport();
    } catch (error) {
      throw new McpConnectError(wordsOf(error, link));
    }
    try {
      if (made instanceof StreamableHTTPClientTransport) {
        link.client.setVersionNegotiation({ mode: "auto", probe: { timeoutMs: probeWaitMs } });
        try {
          await link.client.connect(made);
        } catch (error) {
          // Over HTTP the library calls an unanswered probe an outage, but a
          // 2025-era server that answers the unknown `server/discover` with
          // another request's id leaves it just as unanswered and connects the
          // older way (#1379). The library has already closed `made`.
          if (!isProbeTimeout(error, probeWaitMs)) throw error;
          await link.client.connect(transport(), { prior: { kind: "legacy" } });
        }
      } else await link.client.connect(made);
    } catch (error) {
      await link.client.close().catch(() => undefined);
      throw (id ? signedOutBy(id, error) : undefined) ?? new McpConnectError(wordsOf(error, link));
    }
    return link;
  };

  /** Servers being added: their line, so the broker starts one before it is saved. */
  const adding = new Map<string, Pick<McpSavedServer, "name" | "runs" | "network">>();
  const nameOf = (id: string): string =>
    servers.find((entry) => entry.id === id)?.name ?? adding.get(id)?.name ?? id;
  const networkOf = (id: string): NonNullable<McpSavedServer["network"]> =>
    servers.find((entry) => entry.id === id)?.network ?? adding.get(id)?.network ?? "public";
  const setHealth = (id: string, health: McpSavedServer["health"]) => {
    if (servers.some((entry) => entry.id === id)) update(id, { health });
  };

  /** The sign-in ended: the row says so, and every request refuses until the person signs in again. */
  const signedOut = (id: string): McpSignedOutError => {
    access.delete(id);
    setHealth(id, "needs_reauth");
    return new McpSignedOutError(
      `${nameOf(id)} is signed out. Sign in again in Settings → Integrations.`,
    );
  };

  /** A request a signed-in server refused even with a key just renewed: signed out. */
  const signedOutBy = (id: string, error: unknown): McpSignedOutError | undefined => {
    if (error instanceof McpSignedOutError) return error;
    if (!signInOf(id)) return undefined;
    if (
      error instanceof UnauthorizedError ||
      (SdkHttpError.isInstance(error) && error.status === 401)
    )
      return signedOut(id);
    return undefined;
  };

  /** Two servers sending to one sign-in address under different classes: the strictest. */
  const sendsUnder = (url: string, network: NonNullable<McpSavedServer["network"]>) => {
    const href = new URL(url).href;
    const sent = brokerNetworks.get(href);
    brokerNetworks.set(href, sent && sent !== network ? "public" : network);
  };

  let signInRegistered = false;
  /**
   * The sign-in broker: a server's lasting key, in the renewal's
   * refresh_token field or the revocation's token field, sent to the token
   * or revocation address its sign-in named and nowhere else, with the
   * client's own key where the sign-in gave one; and, signing in again with
   * the person's own app, that app's kept secret added to the code's trade
   * for keys, sent only to the token address saved with the sign-in.
   * Signing in to the server in Settings is the consent, so it declares the
   * app's own sign-in and Secrets runs each renewal, each such trade and the
   * revoke at removal without asking (docs/secrets.md, "App sign-ins").
   */
  const registerSignIn = (keys: IntegrationKeys) => {
    if (signInRegistered) return;
    signInRegistered = true;
    keys.registerBroker(
      httpSecretBroker({
        id: SIGN_IN_BROKER,
        label: `${INTEGRATION_KIND_NAMES.mcp} sign-in`,
        signIn: true,
        resolve: (input) => {
          if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
          const { server: id, op } = input;
          if (typeof id !== "string") return undefined;
          if (op === "exchange") return exchangeRequest(id, input.form);
          if (op !== "renew" && op !== "revoke") return undefined;
          // Only a sign-in this binding holds; never a reference a caller made up.
          const held = forgetting.get(id);
          const signIn = op === "renew" ? signInOf(id) : held?.signIn;
          const url = op === "renew" ? signIn?.token : signIn?.revoke;
          if (!signIn?.key || !url) return undefined;
          const name = op === "renew" ? nameOf(id) : (held?.name ?? nameOf(id));
          const form: Record<string, string> =
            op === "renew"
              ? {
                  grant_type: "refresh_token",
                  ...(signIn.resource ? { resource: signIn.resource } : {}),
                }
              : { token_type_hint: "refresh_token" };
          const credentials: Record<string, HttpCredential> = {
            refresh: {
              ref: signIn.key,
              delivery: { kind: "form", name: op === "renew" ? "refresh_token" : "token" },
            },
          };
          addClient(signIn, form, credentials);
          const network = op === "renew" ? networkOf(id) : (held?.network ?? "public");
          sendsUnder(url, network);
          return {
            url,
            method: "POST",
            headers: { accept: "application/json" },
            form,
            credentials,
            operation:
              op === "renew"
                ? m.integrationsMcpRenewOperation({ name })
                : m.integrationsMcpRevokeOperation({ name }),
            read: false,
            result:
              op === "renew"
                ? m.integrationsMcpRenewResult({ name })
                : m.integrationsMcpRevokeResult(),
          };
        },
        send: (url, init) =>
          guardedSignInFetch(
            brokerNetworks.get(url) ?? "public",
            options.resolve,
            restrict(),
          )(url, {
            ...init,
            signal: AbortSignal.timeout(SIGN_IN_REQUEST_MS),
          }),
      }),
    );
  };

  /**
   * The code a sign-in again with the person's own app brought back, traded
   * for keys with the app's secret from Secrets: only for a sign-in again
   * this binding is making, only the fields such a trade sends, only back to
   * its own return address, and only at the token address saved with the
   * sign-in it replaces, whatever the server's documents name now.
   */
  const exchangeRequest = (id: string, sent: unknown) => {
    const held = exchanging.get(id);
    const form = held && exchangeForm(sent, held.signIn, mcpOwnAppReturn(ownAppPort), held.token);
    if (!held || !form) return undefined;
    const credentials: Record<string, HttpCredential> = {};
    addClient(held.signIn, form, credentials);
    const name = nameOf(id);
    sendsUnder(held.token, networkOf(id));
    return {
      url: held.token,
      method: "POST",
      headers: { accept: "application/json" },
      form,
      credentials,
      operation: m.integrationsMcpSignInOperation({ name }),
      read: false,
      result: m.integrationsMcpSignInResult({ name }),
    };
  };

  /**
   * A sign-in again with the person's own app: its code traded for keys
   * through Secrets, which adds the app's secret the person gave at first.
   */
  const exchangeKept = async (
    id: string,
    name: string,
    held: { signIn: McpSavedSignIn; token: string },
    form: URLSearchParams,
  ): Promise<Response> => {
    const keys = options.keys;
    if (!keys?.shown())
      throw new McpSignInError(
        `${name} keeps its app's secret in Secrets, which this computer does not offer.`,
      );
    registerSignIn(keys);
    exchanging.set(id, held);
    try {
      const used = await keys.use({
        id: randomUUID(),
        reason: m.integrationsMcpSignInReason({ name }),
        broker: SIGN_IN_BROKER,
        input: { server: id, op: "exchange", form: Object.fromEntries(form) },
      });
      if (used.state === "completed" && used.result instanceof Response) return used.result;
      throw new McpSignInError(
        used.state === "unavailable"
          ? `${name} could not finish its sign-in: Secrets is locked. Unlock it in Settings → Secrets.`
          : `${name} could not finish its sign-in with your app's secret.`,
      );
    } finally {
      if (exchanging.get(id) === held) exchanging.delete(id);
    }
  };

  /** Trade a server's lasting key for a new access key, inside Secrets; one renewal at a time. */
  const renew = (id: string): Promise<void> => {
    const running = renewing.get(id);
    if (running) return running;
    const made = (async () => {
      const signIn = signInOf(id);
      const name = nameOf(id);
      if (!signIn?.key) throw signedOut(id);
      const keys = options.keys;
      if (!keys?.shown())
        throw new McpConnectError(
          `${name} keeps its sign-in in Secrets, which this computer does not offer, so it cannot connect here.`,
        );
      registerSignIn(keys);
      const used = await keys.use({
        id: randomUUID(),
        reason: m.integrationsMcpRenewReason({ name }),
        broker: SIGN_IN_BROKER,
        input: { server: id, op: "renew" },
      });
      if (used.state === "unavailable") {
        setHealth(id, "unavailable");
        throw new McpConnectError(
          `${name} could not renew its sign-in: Secrets is locked. Unlock it in Settings → Secrets.`,
        );
      }
      const response = used.state === "completed" ? used.result : undefined;
      if (!(response instanceof Response)) {
        setHealth(id, "unavailable");
        throw new McpConnectError(`Could not reach ${name}'s sign-in to renew it.`);
      }
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      const token =
        typeof body.access_token === "string" && body.access_token ? body.access_token : undefined;
      if (!response.ok || !token) {
        // The sign-in refused the lasting key or the client itself: signed out there, or revoked.
        if (response.status === 400 || response.status === 401) throw signedOut(id);
        setHealth(id, "unavailable");
        throw new McpConnectError(`${name}'s sign-in did not renew (status ${response.status}).`);
      }
      const expiresAt = expiryOf(body.expires_in, now());
      access.set(id, { token, ...(expiresAt !== undefined ? { expiresAt } : {}) });
      // A new lasting key replaces the old one in place, under its reference.
      if (typeof body.refresh_token === "string" && body.refresh_token)
        await keys.keepHidden({
          ref: signIn.key,
          label: `${name} sign-in`,
          value: Buffer.from(body.refresh_token, "utf8"),
        });
    })().finally(() => {
      renewing.delete(id);
    });
    renewing.set(id, made);
    return made;
  };

  /**
   * The key a signed-in server's requests carry: renewed before it runs
   * out, and once more when the server refuses it; a refusal after that is
   * the transport's, which `signedOutBy` reads as signed out.
   */
  const authOf = (id: string): AuthProvider => ({
    token: async () => {
      const held = access.get(id);
      if (!held || (held.expiresAt !== undefined && held.expiresAt - now() < RENEW_EARLY_MS))
        await renew(id);
      return access.get(id)?.token;
    },
    onUnauthorized: async () => {
      access.delete(id);
      await renew(id);
    },
  });

  /**
   * Tell the server's sign-in to forget a sign-in, as far as it offers and
   * can be reached, then forget its keys here either way. An access key
   * still in memory is revoked by itself; the lasting key through Secrets.
   */
  const forgetSignIn = async (
    signIn: McpSavedSignIn,
    network: NonNullable<McpSavedServer["network"]>,
    token: string | undefined,
    name = nameOf(signIn.id),
  ) => {
    const keys = options.keys;
    if (signIn.revoke) {
      if (token && signIn.clientAuth === "none")
        await guardedSignInFetch(
          network,
          options.resolve,
          restrict(),
        )(signIn.revoke, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            token,
            token_type_hint: "access_token",
            client_id: signIn.clientId,
          }).toString(),
          signal: AbortSignal.timeout(SIGN_IN_REQUEST_MS),
        }).catch(() => undefined);
      if (signIn.key && keys?.shown()) {
        registerSignIn(keys);
        forgetting.set(signIn.id, { signIn, name, network });
        await keys
          .use({
            id: randomUUID(),
            reason: m.integrationsMcpRevokeReason({ name }),
            broker: SIGN_IN_BROKER,
            input: { server: signIn.id, op: "revoke" },
          })
          .catch(() => undefined);
        forgetting.delete(signIn.id);
      }
    }
    if (keys)
      for (const ref of [signIn.key, signIn.clientKey])
        if (ref && !stillNamed(ref)) await keys.forgetHidden(ref).catch(() => false);
  };

  /**
   * A Secrets entry a kept or pending sign-in still names, such as the
   * person's own app's secret, which a sign-in again shares with the one
   * it replaces.
   */
  const stillNamed = (ref: string) =>
    [...signIns, ...pendingSignIns.values()].some(
      (entry) => entry.key === ref || entry.clientKey === ref,
    );

  /**
   * Sign in to the server saved at `url` in the person's browser, keep its keys -
   * the lasting key and any client key in Secrets, the access key in
   * memory - and hold the sign-in as pending under `id` until it is saved.
   * It answers this attempt's own sign-in, which `dropPending` undoes.
   */
  const signInFor = async (
    id: string,
    name: string,
    url: string,
    network: NonNullable<McpSavedServer["network"]>,
    challenge: McpChallenge,
    handle: IntegrationSignInHandle,
    /** The sign-in with the person's own app this one replaces, whose app it uses again. */
    earlier?: McpSavedSignIn,
  ): Promise<PendingSignIn> => {
    const open = options.open;
    const keys = options.keys;
    if (!open || !keys?.shown())
      throw new McpConnectError(
        `${name} asks for a sign-in, which Infinitary keeps in Secrets. Secrets is not offered on this computer.`,
      );
    const again = earlier?.ownApp ? earlier : undefined;
    const app = ownAppOf(handle.app, again, (signIn, token, form) =>
      exchangeKept(id, name, { signIn, token }, form),
    );
    const issued = await signInToServer({
      name,
      server: reachOf(url),
      network,
      challenge,
      signal: handle.signal,
      now,
      ...(options.resolve ? { resolve: options.resolve } : {}),
      restrictLoopback: restrict(),
      ...(app ? { app } : {}),
      appPort: ownAppPort,
      ...(isSlackAddress(url) ? { declared: SLACK_USER_SCOPES } : {}),
      open: async (page, to) => {
        await open(page, to);
        handle.opened({ page, again: () => open(page, to) });
      },
    });
    const kept: string[] = [];
    const keep = async (label: string, value: string) => {
      const ref = await keys.keepHidden({ label, value: Buffer.from(value, "utf8") });
      if (ref) kept.push(ref);
      return ref;
    };
    const key = issued.refreshToken
      ? await keep(`${name} sign-in`, issued.refreshToken)
      : undefined;
    const clientKey = issued.clientSecret
      ? await keep(
          `${name} sign-in app`,
          issued.facts.clientAuth === "client_secret_basic"
            ? Buffer.from(`${issued.facts.clientId}:${issued.clientSecret}`, "utf8").toString(
                "base64",
              )
            : issued.clientSecret,
        )
      : undefined;
    // A sign-in again with the person's app shares its secret's entry with the one it replaces.
    const appKey = app?.kept ? again?.clientKey : clientKey;
    const record: McpSavedSignIn = {
      id,
      ...issued.facts,
      ...(appKey ? { clientKey: appKey } : {}),
      ...(key ? { key } : {}),
      signedInAt: now(),
      ...(app ? { ownApp: true as const } : {}),
    };
    if ((issued.refreshToken && !key) || (issued.clientSecret && !clientKey)) {
      for (const ref of kept) await keys.forgetHidden(ref).catch(() => false);
      await forgetSignIn(
        { ...record, key: undefined, clientKey: undefined },
        network,
        issued.accessToken,
      );
      throw new McpConnectError(
        "Infinitary keeps a server's sign-in in Secrets, which is locked, not set up or cannot open now. Unlock or set it up in Settings → Secrets.",
      );
    }
    // An attempt whose wait ended while it kept its keys never takes the
    // pending sign-in a later attempt for the same server may hold by now.
    if (handle.signal.aborted) {
      await forgetSignIn(record, network, issued.accessToken);
      handle.signal.throwIfAborted();
    }
    pendingSignIns.set(id, record);
    access.set(id, {
      token: issued.accessToken,
      ...(issued.expiresAt !== undefined ? { expiresAt: issued.expiresAt } : {}),
    });
    return { record, token: issued.accessToken };
  };

  /**
   * An attempt's sign-in that did not lead to a working server: the server
   * forgets it too. A later attempt for the same server (Sign in again
   * pressed twice) may hold `id`'s pending sign-in and access key by now,
   * so only this attempt's own are let go.
   */
  const dropPending = async (
    id: string,
    network: NonNullable<McpSavedServer["network"]>,
    mine: PendingSignIn | undefined,
  ) => {
    if (!mine || signIns.includes(mine.record)) return;
    if (pendingSignIns.get(id) === mine.record) pendingSignIns.delete(id);
    if (access.get(id)?.token === mine.token) access.delete(id);
    await forgetSignIn(mine.record, network, mine.token);
  };
  let registered = false;
  /**
   * The broker that starts a server with its kept keys: only a line the
   * person saved or is adding, never one a caller made up. Secrets binds the
   * program, its interpreter, its file arguments and folder and which
   * variable gets which key, and gives the keys to the program as it
   * starts, through this binding's own pipes.
   */
  const register = (keys: IntegrationKeys) => {
    if (registered) return;
    registered = true;
    keys.registerBroker(
      programSecretBroker<Link>({
        id: MCP_BROKER,
        hidden: REDACTED,
        resolve: (input) => {
          if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
          const { server: id, runs: line } = input;
          if (typeof id !== "string" || typeof line !== "string") return undefined;
          const server = servers.find((entry) => entry.id === id) ?? adding.get(id);
          if (!server || server.runs !== line) return undefined;
          let runs: McpRuns;
          try {
            runs = parseRuns(line);
          } catch {
            return undefined;
          }
          if (runs.kind !== "program" || Object.keys(runs.keys).length === 0) return undefined;
          const env = { ...hostEnv(), ...runs.env };
          let program: string;
          try {
            program = programOf(runs, env);
          } catch {
            return undefined;
          }
          return {
            label: server.name,
            program,
            args: runs.args,
            cwd: options.cwd(),
            env,
            keys: runs.keys,
            operation: `Start ${server.name}, an ${INTEGRATION_KIND_NAMES.mcp}, and keep talking to it`,
            result: "Its connection, which Infinitary keeps until the server stops",
          };
        },
        start: (program) => {
          const link = newLink();
          return connectOver(link, () => stdioOf(program, link));
        },
      }),
    );
  };

  /** Start a server whose line names kept keys, through Secrets, or throw words saying why not. */
  const startKept = async (
    server: Pick<McpSavedServer, "id" | "name" | "runs">,
    runs: Extract<McpRuns, { kind: "program" }>,
  ): Promise<Link> => {
    const keys = options.keys;
    if (!keys?.shown())
      throw new McpConnectError(
        `${server.name} keeps its keys in Secrets, which this computer does not offer, so it cannot start here.`,
      );
    // Not there is said here, in words; Secrets would only say it could not.
    programOf(runs, { ...hostEnv(), ...runs.env });
    register(keys);
    const used = await keys.use({
      id: randomUUID(),
      reason: `Infinitary starts ${server.name}, an ${INTEGRATION_KIND_NAMES.mcp} you added in Integrations, with its keys.`,
      broker: MCP_BROKER,
      input: { server: server.id, runs: server.runs },
    });
    const started = (used.state === "completed" ? used.result : undefined) as
      | ProgramStarted<Link>
      | undefined;
    if (!started) throw new McpConnectError(keptWords(used.state, server.name, keys));
    if ("started" in started) return started.started;
    if ("failed" in started) throw new McpConnectError(started.failed);
    throw new McpConnectError(
      `${server.name} did not start: its program changed as it was starting. Try again.`,
    );
  };

  /** Start or reach a server; with `heard`, an address's ask for a sign-in is heard rather than answered. */
  const connect = async (
    server: Pick<McpSavedServer, "id" | "name" | "runs" | "network">,
    heard?: (challenge: McpChallenge) => void,
  ): Promise<Link> => {
    // Every start - an addition, an edit's candidate, a sign-in's probe, a
    // call's or a look's link - is held to the allowlist here once more.
    const refused = policyRefusal(server.runs);
    if (refused) throw new McpConnectError(refused);
    let runs: McpRuns;
    try {
      runs = parseRuns(server.runs);
    } catch (error) {
      throw new McpConnectError(wordsOf(error));
    }
    if (runs.kind === "program" && Object.keys(runs.keys).length > 0)
      return startKept(server, runs);
    const link = newLink();
    return connectOver(link, () => transportOf(server, link, heard), heard ? undefined : server.id);
  };

  /** Reach a server with the sign-in just made: a refusal now is the server's, not an ended sign-in. */
  const connectSignedIn = async (
    server: Pick<McpSavedServer, "id" | "name" | "runs" | "network">,
  ): Promise<Link> => {
    try {
      return await connect(server);
    } catch (error) {
      if (!(error instanceof McpSignedOutError)) throw error;
      throw new McpConnectError(
        `${server.name} refused the sign-in you just made. Check that the account you signed in with can use it.`,
      );
    }
  };

  const currentLink = (id: string, pending: Promise<Link>, link: Link): Link => {
    if (links.get(id) !== pending || link.closed)
      throw new McpConnectError(m.integrationsMcpEditChanged());
    return link;
  };

  const linkOf = async (id: string): Promise<() => Link> => {
    const server = serverOf(id);
    // Held by the policy: refused with its words, and the row's health stays
    // as it was, so turning the key off starts it again as before.
    const held = heldByPolicy(server);
    if (held) {
      await stop(id);
      throw new McpConnectError(heldWords(server, held));
    }
    // A signed-out row asks for nothing until the person signs in again.
    if (server.health === "needs_reauth" && signInOf(id)) {
      await stop(id);
      throw signedOut(id);
    }
    let pending = links.get(id);
    if (!pending) {
      // Publish the promise before connecting, so all waiters select the same link
      // and see its discovered actions before they decide whether a call can run.
      const starting: Promise<Link> = Promise.resolve().then(async () => {
        let link: Link | undefined;
        try {
          link = await connect(server);
          currentLink(id, starting, link);
          const lists = await listed(link.client);
          currentLink(id, starting, link);
          update(id, { ...savedLists(lists, serverOf(id)), health: "ok" });
          return link;
        } catch (error) {
          if (links.get(id) === starting) {
            links.delete(id);
            if (!(error instanceof McpSignedOutError)) setHealth(id, "unavailable");
          }
          await link?.client.close().catch(() => undefined);
          throw error;
        }
      });
      pending = starting;
      links.set(id, starting);
    }
    const link = await pending;
    if (links.get(id) === pending && link.closed) {
      links.delete(id);
      return linkOf(id);
    }
    return () => touch(id, currentLink(id, pending, link));
  };

  const touch = (id: string, link: Link): Link => {
    clearTimeout(link.idle);
    const owner = links.get(id);
    link.idle = setTimeout(() => {
      if (links.get(id) === owner) void stop(id);
    }, idleMs);
    link.idle.unref?.();
    return link;
  };

  const installLink = (id: string, link: Link) => {
    links.set(id, Promise.resolve(link));
    touch(id, link);
  };

  const stop = async (id: string): Promise<void> => {
    const running = links.get(id);
    if (!running) return;
    links.delete(id);
    const link = await running.catch(() => undefined);
    if (!link) return;
    clearTimeout(link.idle);
    await link.subscription?.close().catch(() => undefined);
    await link.client.close().catch(() => undefined);
  };

  const refresh = async (id: string, link: Link) => {
    const active = links.get(id);
    if ((await active) !== link || links.get(id) !== active) return;
    const lists = await listed(link.client);
    if (links.get(id) === active) update(id, { ...savedLists(lists, serverOf(id)), health: "ok" });
  };

  /** Ask the server to tell about every resource it listed, once for each start. */
  const listen = async (server: McpSavedServer, link: Link) => {
    if (link.listening) return;
    const uris = server.resources.map((resource) => resource.uri);
    if (link.client.getProtocolEra() === "modern") {
      const subscription = await link.client.listen({ resourceSubscriptions: uris });
      link.subscription = subscription;
      void subscription.closed.then((how) => {
        if (how === "local" || link.subscription !== subscription) return;
        // The stream dropped: changes since are not known, so a look starts again.
        link.subscription = undefined;
        link.listening = false;
        link.generation = randomUUID().slice(0, 8);
      });
    } else {
      for (const uri of uris) await link.client.subscribeResource({ uri });
    }
    link.listening = true;
  };

  /**
   * Keep a line's values in Secrets, each under a fresh reference labelled
   * with the server and its variable, and answer the line naming them; a
   * line with no values, or only those that stay on it such as PATH, is
   * answered as it is. Undefined when Secrets cannot keep them now, with
   * none of them kept.
   */
  const keepValues = async (
    keys: IntegrationKeys,
    name: string,
    line: string,
  ): Promise<{ runs: string; kept: string[] } | undefined> => {
    const runs = parseRuns(line);
    const values =
      runs.kind === "program"
        ? Object.entries(runs.env).filter(([variable]) => !STAYS_ON_LINE.has(variable))
        : [];
    if (values.length === 0) return { runs: line, kept: [] };
    const refs: Record<string, string> = {};
    for (const [variable, value] of values) {
      const ref = await keys.keepHidden({
        label: `${name}: ${variable}`,
        value: Buffer.from(value, "utf8"),
        forProgram: true,
      });
      if (!ref) {
        await forgetKept(keys, Object.values(refs));
        return undefined;
      }
      refs[variable] = ref;
    }
    return { runs: runsWithKeys(line, refs), kept: Object.values(refs) };
  };

  /** Forget keys kept for a program that no saved or adding line still names; none while a line cannot be read. */
  const forgetKept = async (keys: IntegrationKeys, refs: readonly string[]) => {
    const named = namedRefs([...servers, ...adding.values()]);
    if (!named) return;
    for (const ref of refs) if (!named.has(ref)) await keys.forgetHidden(ref).catch(() => false);
  };

  let moving: Promise<void> | undefined;
  /**
   * An earlier version kept a server's values on its line: each moves into
   * Secrets, then the line is saved naming them, so an interruption leaves
   * the line as it was. A key kept for a program that no line names - one
   * an interrupted move or addition kept - is forgotten first, but only when
   * the file was read whole and every line in it understood: a damaged file,
   * or one a newer build wrote, never makes a key look unused. Nothing
   * moves while Secrets cannot keep a key.
   */
  const moveKeys = (): Promise<void> => {
    const keys = options.keys;
    if (!keys?.shown()) return Promise.resolve();
    moving ??= (async () => {
      // A sign-in whose server is gone - removed by a build without sign-ins -
      // is forgotten, but only when both files were read whole.
      if (launched && launchedSignIns && adding.size === 0)
        for (const signIn of [...signIns]) {
          if (servers.some((entry) => entry.id === signIn.id)) continue;
          saveSignIns(signIns.filter((entry) => entry.id !== signIn.id));
          for (const ref of [signIn.key, signIn.clientKey])
            if (ref) await keys.forgetHidden(ref).catch(() => false);
        }
      const kept = await keys.programKeys();
      if (!kept) return;
      const named = launched ? namedRefs(servers) : undefined;
      if (named)
        for (const ref of kept) {
          // An addition keeps its keys before its line is saved.
          if (adding.size > 0) break;
          if (!named.has(ref)) await keys.forgetHidden(ref).catch(() => false);
        }
      for (const server of [...servers]) {
        let moved: { runs: string; kept: string[] } | undefined;
        try {
          moved = await keepValues(keys, server.name, server.runs);
        } catch {
          continue;
        }
        if (!moved || moved.kept.length === 0) continue;
        const current = servers.find((entry) => entry.id === server.id);
        if (!current || current.runs !== server.runs || moved.runs.length > RUNS_LENGTH) {
          for (const ref of moved.kept) await keys.forgetHidden(ref).catch(() => false);
          continue;
        }
        update(server.id, { runs: moved.runs });
      }
    })()
      // Tried again at the next launch; a line saved as it was still starts as before.
      .catch(() => undefined)
      .finally(() => {
        moving = undefined;
      });
    return moving;
  };

  const { look: slackLook } = slackEventLooks(now, nameOf, signedOut, {
    reach: slackApiReach(options.slackReach, networkOf, options.resolve),
    auth: (id) => (signInOf(id) && serverOf(id).health !== "needs_reauth" ? authOf(id) : undefined),
  });
  const slackServer = (server: Pick<McpSavedServer, "runs">): boolean => {
    try {
      const runs = parseRuns(server.runs);
      return runs.kind === "address" && isSlackAddress(runs.url);
    } catch {
      return false;
    }
  };

  const connectionOf = (server: McpSavedServer): IntegrationConnection => ({
    id: server.id,
    account: null,
    health: server.health,
    ...withHeld(heldByPolicy(server)),
    ...withFacts(serverFacts(server.runs)),
    name: server.name,
    runs: server.runs,
    ...runsAtOf(server.runs),
    ...(!isAddress(server.runs) ? { canEditRuns: true as const } : {}),
    actions: actionsOf(server, slackServer(server)),
    ...(slackServer(server) ? { about: SLACK_ABOUT } : {}),
    ...eventsOf(server, slackServer(server)),
    ...(signIns.some((entry) => entry.id === server.id) ? { signIn: true as const } : {}),
    ...(isAddress(server.runs) ? { fence: MCP_DATA_FENCE } : {}),
  });

  return {
    kind: "mcp",
    many: true,
    // A file that could not be read may hold servers, so it is never read as none.
    saved: () => servers.length > 0 || launched === undefined,
    connections: () => servers.map(connectionOf),

    redact: (text) => {
      let out = text;
      for (const { token } of access.values()) if (token) out = out.split(token).join(REDACTED);
      return out;
    },

    add: async (input, claim, signIn) => {
      const { name, runs: typed } = integrationMcpAddSchema.parse(input);
      // The id is held before anything waits, so an overlapping addition takes another.
      const id = freeId(name, servers, claim);
      let network: McpSavedServer["network"];
      let address: string | undefined;
      try {
        const parsed = parseRuns(typed);
        // A line names only keys kept for its own server, which start it with no
        // question; a typed reference could name another server's.
        if (parsed.kind === "program" && Object.keys(parsed.keys).length > 0)
          throw new McpConnectError(
            "Runs names a key kept in Secrets: write the key itself, and Infinitary keeps it in Secrets for this server.",
          );
        // Before its keys are kept or anything is reached.
        const refused = policyRefusal(typed);
        if (refused) throw new McpConnectError(refused);
        if (parsed.kind === "address") {
          address = parsed.url;
          network = (await readMcpDestination(reachOf(address), options.resolve, restrict())).mode;
        }
      } catch (error) {
        throw new McpConnectError(wordsOf(error));
      }
      // Its values go into Secrets first, so the line it saves names them.
      adding.set(id, { name, runs: typed, ...(network ? { network } : {}) });
      let kept: string[] = [];
      let mine: PendingSignIn | undefined;
      try {
        let runs = typed;
        const keys = options.keys;
        if (keys?.shown()) {
          const moved = await keepValues(keys, name, typed);
          if (!moved)
            throw new McpConnectError(
              "Infinitary keeps a server's keys in Secrets, which is locked, not set up or cannot open now. Unlock or set it up in Settings → Secrets.",
            );
          kept = moved.kept;
          runs = moved.runs;
          if (runs.length > RUNS_LENGTH)
            throw new McpConnectError(
              "Runs is too long once its keys are kept in Secrets: shorten it.",
            );
          adding.set(id, { name, runs, ...(network ? { network } : {}) });
        }
        let link: Link;
        let challenge: McpChallenge | undefined;
        try {
          link = await connect(
            { id, name, runs, network },
            address
              ? (heard) => {
                  challenge = heard;
                }
              : undefined,
          );
        } catch (error) {
          // A server that asks for a sign-in: the person signs in in their browser.
          if (!challenge || !address) throw error;
          if (!signIn)
            throw new McpConnectError(
              `${name} asks for a sign-in, which you make in your browser from Settings → Integrations → ${INTEGRATION_KIND_NAMES.mcp}.`,
            );
          mine = await signInFor(id, name, address, network ?? "public", challenge, signIn);
          link = await connectSignedIn({ id, name, runs, network });
        }
        try {
          const lists = savedLists(await listed(link.client));
          // A sign-in its wait ended (cancelled, replaced or past its time
          // limit) while the server answered is never saved.
          if (pendingSignIns.has(id)) signIn?.signal.throwIfAborted();
          // The sign-in first: one left without its server is forgotten at the next start.
          const made = pendingSignIns.get(id);
          if (made) saveSignIns([...signIns.filter((entry) => entry.id !== id), made]);
          pendingSignIns.delete(id);
          save([
            ...servers,
            {
              id,
              name,
              runs,
              ...(network ? { network } : {}),
              health: "ok",
              ...lists,
            },
          ]);
        } catch (error) {
          await link.client.close().catch(() => undefined);
          throw new McpConnectError(wordsOf(error, link));
        }
        kept = [];
        installLink(id, link);
        return id;
      } finally {
        await dropPending(id, network ?? "public", mine);
        adding.delete(id);
        if (kept.length > 0 && options.keys) await forgetKept(options.keys, kept);
      }
    },

    editRuns: async (id, typed, commit) => {
      const before = serverOf(id);
      const earlier = parseRuns(before.runs);
      const proposed = parseRuns(typed);
      if (earlier.kind !== "program" || proposed.kind !== "program")
        throw new McpConnectError(m.integrationsMcpEditUnavailable());
      if (editing.has(id)) throw new McpConnectError(m.integrationsMcpEditChanged());
      if (before.runs === typed) return;
      for (const [name, ref] of Object.entries(proposed.keys))
        if (!Object.hasOwn(earlier.keys, name) || earlier.keys[name] !== ref)
          throw new McpConnectError(m.integrationsMcpEditForeignKey());

      // The candidate has its own broker identity; probing it cannot replace the live link.
      const candidateId = randomUUID();
      const line = [before.runs.trim().slice(0, earlier.assignmentsEnd), typed]
        .filter(Boolean)
        .join(" ");
      const keys = options.keys;
      // Before its keys are kept or the candidate starts.
      const refused = policyRefusal(line);
      if (refused) throw new McpConnectError(refused);
      editing.set(id, candidateId);
      adding.set(candidateId, { name: before.name, runs: line });
      let kept: string[] = [];
      let link: Link | undefined;
      try {
        const parsed = parseRuns(line);
        const needsSecrets =
          parsed.kind === "program" &&
          Object.keys(parsed.env).some((key) => !STAYS_ON_LINE.has(key));
        const moved =
          needsSecrets && keys?.shown() ? await keepValues(keys, before.name, line) : undefined;
        if (needsSecrets && !moved) throw new McpConnectError(m.integrationsMcpEditSecretsLocked());
        kept = moved?.kept ?? [];
        const runs = moved?.runs ?? runsWithKeys(line, {});
        if (runs.length > RUNS_LENGTH) throw new McpConnectError(m.integrationsMcpEditTooLong());
        if (runs === before.runs) return;
        adding.set(candidateId, { name: before.name, runs });
        link = await connect({ id: candidateId, name: before.name, runs });
        const discovered = await listed(link.client);
        const current = serverOf(id);
        if (current.runs !== before.runs || editing.get(id) !== candidateId)
          throw new McpConnectError(m.integrationsMcpEditChanged());
        const lists = savedLists(discovered, current);
        commit(() =>
          save(
            servers.map((entry) =>
              entry === current ? { ...entry, runs, health: "ok", ...lists } : entry,
            ),
          ),
        );
        const stopped = stop(id);
        installLink(id, link);
        link = undefined;
        kept = [];
        await stopped;
        if (keys) await forgetKept(keys, Object.values(earlier.keys));
      } catch (error) {
        // A candidate can print its environment before it answers.
        throw error instanceof McpConnectError || error instanceof McpRunsError
          ? error
          : new McpConnectError(m.integrationsMcpEditCannotConnect());
      } finally {
        await link?.client.close().catch(() => undefined);
        adding.delete(candidateId);
        if (editing.get(id) === candidateId) editing.delete(id);
        if (keys && kept.length > 0) await forgetKept(keys, kept);
      }
    },

    signInAgain: async (id, handle) => {
      const server = serverOf(id);
      if (!isAddress(server.runs))
        throw new McpConnectError(`${server.name} runs on this computer and has no sign-in.`);
      const { url } = parseRuns(server.runs) as Extract<McpRuns, { kind: "address" }>;
      const network = server.network ?? "public";
      // Before the probe and the browser: a blocked server is never signed in to.
      const held = heldByPolicy(server);
      if (held) throw new McpConnectError(heldWords(server, held));
      await stop(id);
      const earlier = signIns.find((entry) => entry.id === id);
      const earlierToken = access.get(id)?.token;
      // What the server asks for now, heard before any key is sent.
      let challenge: McpChallenge = {};
      const probe = await connect(server, (heard) => {
        challenge = heard;
      }).catch(() => undefined);
      await probe?.client.close().catch(() => undefined);
      // A later Sign in again may have signed in while the server answered.
      handle.signal.throwIfAborted();
      access.delete(id);
      let mine: PendingSignIn | undefined;
      try {
        mine = await signInFor(id, server.name, url, network, challenge, handle, earlier);
        const link = await connectSignedIn(server);
        try {
          handle.signal.throwIfAborted();
          const made = pendingSignIns.get(id);
          if (made) saveSignIns([...signIns.filter((entry) => entry.id !== id), made]);
          pendingSignIns.delete(id);
          installLink(id, link);
          await refresh(id, link);
        } catch (error) {
          await link.client.close().catch(() => undefined);
          throw error;
        }
      } catch (error) {
        await dropPending(id, network, mine);
        throw error;
      }
      // The sign-in this one replaced: the server forgets it, and so does Secrets.
      if (earlier) await forgetSignIn(earlier, network, earlierToken);
    },

    check: async (id) => {
      await stop(id);
      await linkOf(id)
        .then(
          (linked) => linked(),
          () => undefined,
        )
        .catch(() => undefined);
      options.changed();
    },

    remove: async (id) => {
      editing.delete(id);
      const removed = servers.find((entry) => entry.id === id);
      void stop(id);
      save(servers.filter((entry) => entry.id !== id));
      // Its sign-in goes with it: the server forgets it where it offers that, and Secrets either way.
      const signIn = signIns.find((entry) => entry.id === id);
      if (signIn) {
        saveSignIns(signIns.filter((entry) => entry.id !== id));
        const token = access.get(id)?.token;
        access.delete(id);
        await forgetSignIn(signIn, removed?.network ?? "public", token, removed?.name);
      }
      // Its keys go with it, unless another line names them.
      const keys = options.keys;
      if (!removed || !keys) return;
      // A line this build cannot read names none it can be sure of.
      const named = namedRefs([removed]);
      const kept = named && (await keys.programKeys().catch(() => undefined));
      if (kept)
        await forgetKept(
          keys,
          [...named].filter((ref) => kept.includes(ref)),
        );
    },

    prepare: async (id) => {
      const linked = await linkOf(id);
      await refresh(id, linked());
    },

    call: async (id, action, input, caller) => {
      const server = serverOf(id);
      // The service checked the caller's policy; this holds the call to it once more.
      const policy = mcpPolicy(caller);
      if (policyRefusal(server.runs, policy))
        return { text: serverBlockedWords(server.name), refused: "refused" };
      if (action === MCP_READ_RESOURCE) {
        const { uri } = input as { uri: string };
        const linked = await linkOf(id);
        const link = linked();
        return { text: resourceAnswer(await link.client.readResource({ uri })) };
      }
      const tool = server.tools.find((entry) => entry.action === action);
      if (!tool) return { text: `${server.name} has no action ${action}.`, refused: "invalid" };
      const facts = serverFacts(server.runs);
      if (facts && toolDenied(policy.deniedMcpTools, facts, tool.tool))
        return { text: toolDeniedWords(server.name, tool.tool), refused: "refused" };
      const slack = slackServer(server);
      const waiting = slack ? slackWaits.refusal(id, tool.tool) : undefined;
      if (waiting) return waiting;
      // The service checked this tool's current declaration and either a
      // persistent grant or the captain's once-only choice before reaching it.
      const linked = await linkOf(id);
      const link = linked();
      let result: CallToolResult;
      try {
        result = (await link.client.callTool({
          name: tool.tool,
          arguments: input as Record<string, unknown>,
        })) as CallToolResult;
      } catch (error) {
        // A key the server refused, or one that could not be renewed, never reached the tool.
        const out = signedOutBy(id, error);
        if (out) throw out;
        if (error instanceof McpConnectError) throw error;
        // Slack refused the call for its rate: the tool did not run, and waits out its Retry-After.
        const waited =
          slack && SdkHttpError.isInstance(error) && error.status === 429
            ? slackWaits.limited(id, tool.tool)
            : undefined;
        if (waited) return waited;
        // The call left for the server: whether its tool acted is not known.
        throw new IntegrationOutcomeUnknown(error instanceof Error ? error.message : String(error));
      }
      return toolAnswer(result);
    },

    look: async (id, event, cursor, filter): Promise<IntegrationLook> => {
      const server = serverOf(id);
      if (slackServer(server) && isSlackEvent(event)) return slackLook(id, event, cursor, filter);
      if (event !== MCP_RESOURCE_EVENT || !server.subscribe || server.resources.length === 0)
        throw new McpConnectError(`${server.name} tells of nothing called ${event}.`);
      const linked = await linkOf(id);
      const link = linked();
      await listen(server, link);
      linked();
      const now = `${link.generation}:${link.seq}`;
      if (cursor === null) return { cursor: now, items: [] };
      const [generation, seqText] = cursor.split(":");
      const since = Number(seqText);
      const oldest = link.changes[0]?.seq ?? link.seq + 1;
      if (
        generation !== link.generation ||
        !Number.isInteger(since) ||
        since > link.seq ||
        oldest > since + 1
      )
        return { cursor: now, items: [], resynced: true };
      const titles = new Map(server.resources.map((resource) => [resource.uri, titleOf(resource)]));
      return {
        cursor: now,
        items: link.changes
          .filter((change) => change.seq > since)
          .map((change) => ({
            id: `${link.generation}-${change.seq}`,
            summary: `${titles.get(change.uri) ?? change.uri} changed (${change.uri})`,
          })),
      };
    },

    close: async () => {
      await Promise.all([...links.keys()].map((id) => stop(id)));
    },

    moveKeys,

    /** The policy changed: a server it now holds stops at once, and every row says where it stands. */
    policyChanged: async () => {
      await Promise.all(
        servers.filter((server) => heldByPolicy(server)).map((server) => stop(server.id)),
      );
      options.changed();
    },
  };
}

/** Where a saved line runs, for its row's line; a line that cannot be read names nowhere. */
function runsAtOf(line: string): Pick<IntegrationConnection, "runsAt"> {
  try {
    const runs = parseRuns(line);
    if (runs.kind === "program") return { runsAt: { kind: "program" } };
    return { runsAt: { kind: "address", host: new URL(runs.url).host } };
  } catch {
    return {};
  }
}

/**
 * The library's verdict on a probe that heard no answer with its own id
 * within `wait`; a later request's timeout carries the 60 s default instead.
 */
function isProbeTimeout(error: unknown, wait: number): boolean {
  if (!SdkError.isInstance(error) || error.code !== SdkErrorCode.RequestTimeout) return false;
  const data = error.data as { timeout?: unknown } | undefined;
  return data?.timeout === wait;
}

function isAddress(line: string): boolean {
  try {
    return parseRuns(line).kind === "address";
  } catch {
    return false;
  }
}

/** What a server's 401 said about its sign-in (RFC 9728 §5.1). */
function challengeOf(response: Response): McpChallenge {
  const { resourceMetadataUrl, scope } = extractWWWAuthenticateParams(response);
  return { ...(resourceMetadataUrl ? { resourceMetadataUrl } : {}), ...(scope ? { scope } : {}) };
}

/** Every kept key's reference the lines name; undefined when a line cannot be read, since it might name any. */
function namedRefs(servers: readonly Pick<McpSavedServer, "runs">[]): Set<string> | undefined {
  const named = new Set<string>();
  for (const server of servers) {
    let runs: McpRuns;
    try {
      runs = parseRuns(server.runs);
    } catch {
      return undefined;
    }
    if (runs.kind === "program") for (const ref of Object.values(runs.keys)) named.add(ref);
  }
  return named;
}

function keptWords(state: UseState, name: string, keys: IntegrationKeys): string {
  switch (state) {
    case "denied":
      return `You did not allow ${name} its keys, so it did not start.`;
    case "cancelled":
      return `${name} did not start: its start was cancelled before it had its keys.`;
    case "expired":
      return `${name} did not start: nobody answered whether it may have its keys.`;
    case "unavailable":
      return keys.shown()
        ? `${name} could not get its keys: Secrets is locked, or a key is no longer there. Unlock Secrets in Settings → Secrets, or remove ${name} and add it again.`
        : `${name} keeps its keys in Secrets, which this computer does not offer, so it cannot start here.`;
    default:
      return `${name} did not start: a key or your decisions changed while it waited. Try again.`;
  }
}

/**
 * An id for a new server from its name: `mcp-` and the name's words, never
 * one in use or one `claim` refuses.
 */
function freeId(
  name: string,
  servers: readonly McpSavedServer[],
  claim: (id: string) => boolean = () => true,
): string {
  const words =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36)
      .replace(/-+$/, "") || "server";
  const base = `mcp-${words}`;
  const taken = new Set(servers.map((server) => server.id));
  let id = base;
  for (let count = 2; taken.has(id) || !claim(id); count++) id = `${base}-${count}`;
  return id;
}

function wordsOf(error: unknown, link?: Link): string {
  if (
    error instanceof McpAddressError ||
    error instanceof McpRunsError ||
    error instanceof McpConnectError ||
    error instanceof McpSignInError
  )
    return error.message;
  if (
    error instanceof UnauthorizedError ||
    (SdkHttpError.isInstance(error) && [401, 403].includes(error.status))
  )
    return `The server asks for a sign-in, which an ${INTEGRATION_KIND_NAMES.mcp} added here cannot give yet.`;
  if (SdkHttpError.isInstance(error) && error.status === 404)
    return "Nothing answers at that address.";
  // Slack answers 400 to every request from an app whose MCP switch is off.
  if (link?.slack && SdkHttpError.isInstance(error) && error.status === 400)
    return m.integrationsSlackMcpOff();
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ENOENT") return "That program could not be found on this computer.";
  if (code && /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/.test(code))
    return "The server's certificate could not be verified.";
  if (
    code &&
    ["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "ECONNRESET", "ETIMEDOUT"].includes(code)
  )
    return "The server could not be reached.";
  // Its last few lines, since a program's last line alone is often only where its log went.
  const said = (link?.stderr ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-STDERR_LINES)
    .join(" ");
  if (said) return `The program stopped before it answered. It said: ${clipStart(said, 400)}`;
  const message = error instanceof Error ? error.message : String(error);
  return `The server did not answer as an MCP server: ${clip(message, 200)}`;
}

const withHeld = (held: HeldReason | undefined) =>
  held === "server-policy" ? { blocked: true as const } : held ? { held } : {};
const withFacts = (mcpServer: McpServerFacts | undefined) => (mcpServer ? { mcpServer } : {});
