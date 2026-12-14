import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { type NotesHttpServer, type StandInEra, serveNotesHttp } from "./mcpStandIn";

/**
 * A stand-in MCP server that asks for a sign-in, for the sign-in's tests
 * (docs/integrations.md, "MCP servers that sign in"): the notes server of
 * `mcpStandIn.ts`, which answers 401 without a key it issued, and its
 * sign-in at another address, the way the MCP authorization rules describe
 * one - its documents (RFC 9728, RFC 8414), registration (RFC 7591), a
 * sign-in page that answers at once as the person would, PKCE (S256), the
 * token address with renewal, revocation (RFC 7009) and the issuer on the
 * way back (RFC 9207).
 *
 * `browse` stands in for the person's browser: it opens the page the app
 * opened and follows the sign-in's answer back to the app.
 */

export type SignInStandInOptions = {
  /** The sign-in lets apps register themselves; false is one that needs an app of the person's own. */
  register?: boolean;
  /** Each renewal hands a new lasting key and ends the one before. */
  rotate?: boolean;
  /** Seconds an access key lasts. */
  lifetime?: number;
  /** Addresses the sign-in's document names in place of its own, as a hostile or broken one might. */
  endpoints?: { token?: string };
  /** The sign-in gives each app a key of its own and takes it this way at its token address (RFC 7591 §3.2.1). */
  clientAuth?: "client_secret_basic" | "client_secret_post";
  /** The server refuses every key, even one the sign-in just issued. */
  refuseKeys?: boolean;
  /** The sign-in's document never answers. */
  silent?: boolean;
  /**
   * An app the person registered there by hand, with the one address it
   * returns to and its secret if it has one, taken at the token address the
   * way `clientAuth` says (none without a secret). With `scopes`, the
   * sign-in page refuses a request for any scope the app does not declare,
   * as Slack's does (`invalid_scope`).
   */
  ownApp?: { id: string; redirect: string; secret?: string; scopes?: readonly string[] };
  /** The scopes the server's document lists, named by no 401, as Slack's server answers. */
  listed?: readonly string[];
  /** The scope the token answer grants, whatever the page was asked for. */
  grant?: string;
};

type Client = { id: string; redirects: string[]; secret?: string; scopes?: readonly string[] };
type Code = {
  client: string;
  redirect: string;
  challenge: string;
  resource?: string;
  scope?: string;
};

/** The MCP server behind a sign-in: its address and how it closes. */
export type SignedInServer = { url: string; close: () => Promise<void> };

export type SignInStandIn<Server extends SignedInServer = NotesHttpServer> = {
  notes: Server;
  /** The server's address, as a person adds it. */
  url: string;
  /** The sign-in's own address, another than the server's. */
  issuer: string;
  /** Every client that registered, by id. */
  clients: Map<string, Client>;
  /** The scope each sign-in page was asked for, in order, empty when it named none. */
  scopesAsked: string[];
  /** Each renewal's lasting key, in order. */
  renewals: string[];
  /** Every lasting key a renewal was asked with, refused or not, in order. */
  renewalsAsked: string[];
  /** Every token revoked, in order. */
  revoked: string[];
  /** How many times the sign-in's document was asked for. */
  readonly documentsAsked: number;
  /** The access keys the server still takes. */
  access: Set<string>;
  /** The lasting keys the sign-in still renews. */
  lasting: Set<string>;
  /**
   * Sees each request to the server, with the access key it carries if any;
   * true keeps it unanswered for the test to answer later, as a server slow
   * to answer one connection.
   */
  hold?: (bearer: string | undefined, reply: ServerResponse) => boolean;
  /** The person's browser: open the page, answer it as the person would, and follow the way back. */
  browse: (page: string, answer?: "approve" | "decline") => Promise<string>;
  /** Every access key ends, as when they run out early. */
  expireAccess: () => void;
  /** Every key ends there, as when the person signs out on the service's own site. */
  signOutThere: () => void;
  close: () => Promise<void>;
};

const SCOPE = "notes:read notes:write";

function read(request: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

function json(reply: ServerResponse, status: number, body: unknown) {
  reply.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  reply.end(JSON.stringify(body));
}

export function serveSignInNotes(
  era: StandInEra,
  options: SignInStandInOptions = {},
): Promise<SignInStandIn> {
  return serveSignIn((guard) => serveNotesHttp(era, undefined, guard), options);
}

/**
 * The sign-in in front of any MCP server `serve` starts: `guard` answers
 * the sign-in's documents and every request without a key it issued, and
 * the server answers the rest (`slackStandIn.ts` serves Slack's tools).
 */
export async function serveSignIn<Server extends SignedInServer>(
  serve: (guard: (request: IncomingMessage, reply: ServerResponse) => boolean) => Promise<Server>,
  options: SignInStandInOptions = {},
): Promise<SignInStandIn<Server>> {
  const clients = new Map<string, Client>();
  if (options.ownApp)
    clients.set(options.ownApp.id, {
      id: options.ownApp.id,
      redirects: [options.ownApp.redirect],
      ...(options.ownApp.secret ? { secret: options.ownApp.secret } : {}),
      ...(options.ownApp.scopes ? { scopes: options.ownApp.scopes } : {}),
    });
  const scopesAsked: string[] = [];
  const codes = new Map<string, Code>();
  const access = new Set<string>();
  const lasting = new Set<string>();
  const renewals: string[] = [];
  const renewalsAsked: string[] = [];
  const revoked: string[] = [];
  const token = () => randomBytes(18).toString("base64url");
  let notesOrigin = "";
  let documentsAsked = 0;
  let issuer = "";

  const issue = (code: Pick<Code, "scope">, refresh?: string) => {
    const accessToken = token();
    access.add(accessToken);
    let refreshToken = refresh;
    if (!refreshToken || options.rotate) {
      if (refreshToken) lasting.delete(refreshToken);
      refreshToken = token();
      lasting.add(refreshToken);
    }
    const scope = options.grant ?? code.scope;
    return {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: options.lifetime ?? 3600,
      ...(refresh && !options.rotate ? {} : { refresh_token: refreshToken }),
      ...(scope ? { scope } : {}),
    };
  };

  const signIn = createServer((request, reply) => {
    void (async () => {
      const url = new URL(request.url ?? "/", issuer);
      const raw = request.method === "POST" ? await read(request) : "";
      const body = new URLSearchParams(raw);
      if (request.method === "GET" && url.pathname === "/.well-known/oauth-authorization-server") {
        documentsAsked += 1;
        if (options.silent) return;
        json(reply, 200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: options.endpoints?.token ?? `${issuer}/token`,
          revocation_endpoint: `${issuer}/revoke`,
          ...(options.register === false ? {} : { registration_endpoint: `${issuer}/register` }),
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: [options.clientAuth ?? "none"],
          authorization_response_iss_parameter_supported: true,
        });
        return;
      }
      if (request.method === "POST" && url.pathname === "/register" && options.register !== false) {
        const asked = JSON.parse(raw) as { redirect_uris?: unknown };
        const redirects = Array.isArray(asked.redirect_uris)
          ? asked.redirect_uris.filter((entry): entry is string => typeof entry === "string")
          : [];
        if (redirects.length === 0) {
          json(reply, 400, { error: "invalid_redirect_uri" });
          return;
        }
        const id = `client-${clients.size + 1}`;
        const secret = options.clientAuth ? token() : undefined;
        clients.set(id, { id, redirects, ...(secret ? { secret } : {}) });
        json(reply, 201, {
          client_id: id,
          ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
          client_id_issued_at: Math.floor(Date.now() / 1000),
          redirect_uris: redirects,
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: options.clientAuth ?? "none",
        });
        return;
      }
      if (request.method === "GET" && url.pathname === "/authorize") {
        const client = clients.get(url.searchParams.get("client_id") ?? "");
        const redirect = url.searchParams.get("redirect_uri") ?? "";
        if (
          !client?.redirects.includes(redirect) ||
          url.searchParams.get("response_type") !== "code" ||
          url.searchParams.get("code_challenge_method") !== "S256" ||
          !url.searchParams.get("code_challenge") ||
          !url.searchParams.get("state")
        ) {
          reply.writeHead(400).end("Bad sign-in request");
          return;
        }
        const back = new URL(redirect);
        back.searchParams.set("state", url.searchParams.get("state") as string);
        back.searchParams.set("iss", issuer);
        const asked = url.searchParams.get("scope") ?? "";
        scopesAsked.push(asked);
        const allowed = client.scopes;
        if (allowed && asked.split(" ").some((one) => one && !allowed.includes(one)))
          back.searchParams.set("error", "invalid_scope");
        else if (url.searchParams.get("answer") === "decline")
          back.searchParams.set("error", "access_denied");
        else {
          const code = token();
          const resource = url.searchParams.get("resource");
          const scope = url.searchParams.get("scope");
          codes.set(code, {
            client: client.id,
            redirect,
            challenge: url.searchParams.get("code_challenge") as string,
            ...(resource ? { resource } : {}),
            ...(scope ? { scope } : {}),
          });
          back.searchParams.set("code", code);
        }
        reply.writeHead(302, { location: back.href }).end();
        return;
      }
      if (request.method === "POST" && url.pathname === "/token") {
        const basic = /^Basic (.+)$/.exec(request.headers.authorization ?? "")?.[1];
        const [basicId, basicSecret] = basic
          ? Buffer.from(basic, "base64").toString("utf8").split(":")
          : [];
        const client = basicId ?? body.get("client_id") ?? "";
        const registered = clients.get(client);
        const secret = basic ? basicSecret : body.get("client_secret");
        if (
          !registered ||
          (registered.secret !== undefined && secret !== registered.secret) ||
          (options.clientAuth === "client_secret_basic" && !basic) ||
          (options.clientAuth === "client_secret_post" && basic)
        ) {
          json(reply, 401, { error: "invalid_client" });
          return;
        }
        if (body.get("grant_type") === "authorization_code") {
          const code = codes.get(body.get("code") ?? "");
          codes.delete(body.get("code") ?? "");
          const verifier = body.get("code_verifier") ?? "";
          const challenge = createHash("sha256").update(verifier).digest("base64url");
          if (
            !code ||
            code.client !== client ||
            code.redirect !== body.get("redirect_uri") ||
            code.challenge !== challenge ||
            (code.resource ?? null) !== body.get("resource")
          ) {
            json(reply, 400, { error: "invalid_grant" });
            return;
          }
          json(reply, 200, issue(code));
          return;
        }
        if (body.get("grant_type") === "refresh_token") {
          const refresh = body.get("refresh_token") ?? "";
          renewalsAsked.push(refresh);
          if (!lasting.has(refresh) || body.get("resource") !== `${notesOrigin}/mcp`) {
            json(reply, 400, { error: "invalid_grant" });
            return;
          }
          renewals.push(refresh);
          json(reply, 200, issue({ scope: SCOPE }, refresh));
          return;
        }
        json(reply, 400, { error: "unsupported_grant_type" });
        return;
      }
      if (request.method === "POST" && url.pathname === "/revoke") {
        const revoking = body.get("token") ?? "";
        revoked.push(revoking);
        access.delete(revoking);
        lasting.delete(revoking);
        reply.writeHead(200).end();
        return;
      }
      reply.writeHead(404).end();
    })();
  });
  await new Promise<void>((resolve) => signIn.listen(0, "127.0.0.1", resolve));
  issuer = `http://127.0.0.1:${(signIn.address() as AddressInfo).port}`;

  const notes = await serve((request, reply) => {
    const url = new URL(request.url ?? "/", notesOrigin);
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp") {
      json(reply, 200, {
        resource: `${notesOrigin}/mcp`,
        authorization_servers: [issuer],
        scopes_supported: options.listed ? [...options.listed] : SCOPE.split(" "),
      });
      return true;
    }
    const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1];
    if (standIn.hold?.(bearer, reply)) return true;
    if (bearer && access.has(bearer) && !options.refuseKeys) return false;
    reply.writeHead(401, {
      "www-authenticate": `Bearer resource_metadata="${notesOrigin}/.well-known/oauth-protected-resource/mcp"${options.listed ? "" : `, scope="${SCOPE}"`}`,
    });
    reply.end();
    return true;
  });
  notesOrigin = new URL(notes.url).origin;

  const standIn: SignInStandIn<Server> = {
    notes,
    url: notes.url,
    issuer,
    clients,
    scopesAsked,
    renewals,
    renewalsAsked,
    revoked,
    get documentsAsked() {
      return documentsAsked;
    },
    access,
    lasting,
    browse: async (page, answer = "approve") => {
      const opened = new URL(page);
      if (answer === "decline") opened.searchParams.set("answer", "decline");
      const consent = await fetch(opened, { redirect: "manual" });
      const back = consent.headers.get("location");
      if (!back) throw new Error(`The sign-in page answered ${consent.status}.`);
      return (await fetch(back)).text();
    },
    expireAccess: () => access.clear(),
    signOutThere: () => {
      access.clear();
      lasting.clear();
    },
    close: async () => {
      await notes.close();
      signIn.closeAllConnections();
      await new Promise<void>((resolve) => signIn.close(() => resolve()));
    },
  };
  return standIn;
}
