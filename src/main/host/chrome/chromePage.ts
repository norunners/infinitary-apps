import { BROWSER_SCHEMES, opensAnotherApp } from "@core/browser/destinations";
import {
  FORM_RESEND,
  type HostBrowserCookies,
  type HostBrowserOpen,
  type HostBrowserPage,
  type HostBrowserViewport,
  type HostLoadOutcome,
  type HostPageEvents,
} from "@core/host";
import {
  type AskGrants,
  endAsks,
  layOut,
  type PageClipboard,
  type ProtocolPage,
  pageDrawn,
  pageSend,
  pageStorage,
  prepareProtocolPage,
  protocolCommands,
  protocolMessage,
  protocolState,
  restream,
  screencast,
  streamCapture,
} from "../pageProtocol";
import type { CdpPipe } from "./cdpPipe";
import { PageFrameIds } from "./pageFrameIds";

/**
 * One task page in Google Chrome (docs/task-browser.md, "Installed browser engines"): a tab of the task's own empty Chrome context, driven over
 * Chrome's protocol through the page's flattened session. What every engine
 * does the same comes from `../pageProtocol.ts`; this file re-makes over the
 * protocol what the built-in engine gets from Electron: the core's `allow`
 * on every request, the guard's sign-in, refusals, navigation and loads.
 */

/** How long a load the page started on its own is waited for. */
const SETTLE_MS = 10_000;
/** A screenshot must finish before the browser command's overall deadline. */
const CAPTURE_MS = 5_000;
/**
 * How long after Chrome starts a move to another app the page goes to a
 * blank page and back: Chrome asks the computer which app claims the
 * address before it shows its question, and a page that went away before
 * the question came would still get it (INF-10590's lab waited this long).
 */
const RECOVER_AFTER_MS = 800;
/**
 * The policy a page's documents load under from its return from the blank
 * page until new input reaches it: their frames load only what a browser
 * loads itself, so a frame written in them never asks for another app.
 * Chrome 158 refused such an ask by itself until new input reached the page;
 * Chrome 159 lets it ask and shows a new question.
 */
const RETURN_POLICY = `frame-src ${BROWSER_SCHEMES.map((scheme) => `${scheme}:`).join(" ")}`;
/**
 * Headers a page answered whole drops: Chrome hands over its body already
 * decoded, so its encoding and length no longer hold, and the network
 * stack stored its cookies as the answer arrived, so answering it whole
 * would set them twice.
 */
const RESTATED = new Set(["content-encoding", "content-length", "transfer-encoding", "set-cookie"]);

function headerOf(headers: { name: string; value: string }[], name: string): string | undefined {
  return headers.find((header) => header.name.toLowerCase() === name)?.value;
}

/**
 * Whether an answer is a page shown in the browser, whose markup can hold
 * frames. Only such a page is answered whole under the return's policy:
 * reading a download's or a picture's body whole would hold it in memory
 * for nothing.
 */
function holdsFrames(headers: { name: string; value: string }[]): boolean {
  const type = headerOf(headers, "content-type")?.split(";")[0]?.trim().toLowerCase();
  const disposition = headerOf(headers, "content-disposition")?.trim().toLowerCase();
  return (
    (type === "text/html" || type === "application/xhtml+xml") &&
    !disposition?.startsWith("attachment")
  );
}

async function withinCapture<T>(action: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      action(abort.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("the browser window did not answer the screenshot")),
          CAPTURE_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

/** Chrome's own name for a failed load, as the built-in engine names it (`ERR_...`). */
export function loadCode(errorText: string): string {
  return errorText.replace(/^net::/, "");
}

/** A redirect's `Location` as the address it leads to, read against the request it answers. */
function resolved(location: string, base: string): string {
  try {
    return new URL(location, base).href;
  } catch {
    return location;
  }
}

/**
 * A paused request's headers as `Fetch.continueRequest` takes them, with the
 * organization's added (`HostBrowserOpen.headers`), each replacing one of the
 * same name in any case. Chrome attaches cookies after this stage, so they
 * are never among the headers replaced.
 */
function withHeaders(
  sent: Record<string, string>,
  added: readonly { name: string; value: string }[],
): { name: string; value: string }[] {
  const names = new Set(added.map((header) => header.name.toLowerCase()));
  return [
    ...Object.entries(sent)
      .filter(([name]) => !names.has(name.toLowerCase()))
      .map(([name, value]) => ({ name, value })),
    ...added,
  ];
}

function outcomeOf(wait: LoadWait): HostLoadOutcome {
  const code = wait.certificate ?? wait.failed;
  return code ? { ok: false, code } : { ok: true };
}

export type ChromePageInput = {
  pipe: CdpPipe;
  sessionId: string;
  targetId: string;
  events: HostPageEvents;
  /** The browser's policy, proxy and refusals: its first page's open. */
  open: HostBrowserOpen;
  viewport: HostBrowserViewport;
  cookies: HostBrowserCookies;
  clipboard: PageClipboard;
  /** What the page's browser was let use (docs/task-browser.md, "A site's asks"). */
  grants: AskGrants;
  /**
   * Pictures come from the page's picture stream, never Chrome's screenshot,
   * which Chrome on Linux never answers for a minimized window.
   */
  pictureFromStream: boolean;
  /** Bring the page's own window forward, or put it back out of sight. */
  showWindow: (shown: boolean) => Promise<void>;
  /**
   * Whether Chrome asks about an address only another app could open, in a
   * question that stops the page taking input: on macOS and Windows only when
   * an app on the browser's computer claims it, and on Linux always.
   */
  claims: (url: string) => boolean;
  /** How the page goes: its whole browser for the first page, its tab for a second one. */
  close: () => void;
};

export type ChromePage = {
  page: HostBrowserPage;
  /** An event from this page's session or a frame or worker attached under it. */
  message: (method: string, params: Record<string, unknown>, sessionId: string) => void;
  /** A worker of the page's browser Chrome attached on its own: its requests are this page's to judge. */
  adopt: (sessionId: string) => void;
  /** Chrome changed the page's address or title. */
  info: (info: { url?: string; title?: string }) => void;
  /** The page went without the core closing it: crashed, closed in Chrome, or Chrome is gone. */
  gone: (reason: string) => void;
  /** A page another page opened closed itself, as a bank's check does once answered. */
  closedItself: () => void;
  /** Whether a frame id is one of this page's, for a download it started. */
  hasFrame: (frameId: string) => boolean;
  /** Settles once Chrome has answered every command that prepared the page; fails if one failed. */
  prepared: Promise<void>;
  /** Let the page run, once the engine hears its events. */
  run: () => Promise<void>;
  /** What an expression reads in the page's own document, as the built-in engine's page answers it. */
  evaluate: (expression: string) => Promise<unknown>;
};

type LoadWait = {
  resolve: (outcome: HostLoadOutcome) => void;
  failed?: string;
  /** A certificate that did not verify ended the load: Chrome then calls it aborted. */
  certificate?: string;
};

/**
 * Make a page Chrome has attached and holds before its first document
 * runs: hear its requests and prepare it as every engine does. The engine
 * lets it run once it hears the page's events (`run`).
 */
export async function driveChromePage(input: ChromePageInput): Promise<ChromePage> {
  const { pipe, sessionId, targetId, events, open } = input;
  // No session is the page's own document, as on the built-in engine; a
  // frame from another site is reached through its own.
  const shared: ProtocolPage = {
    sendTo: <T = Record<string, unknown>>(
      method: string,
      params?: Record<string, unknown>,
      to?: string,
    ): Promise<T> => pipe.send<T>(method, params ?? {}, to ?? sessionId),
    events,
    onRefused: open.onRefused,
    allow: open.allow,
    grants: input.grants,
    alive: () => !closed,
    url: () => url,
    clipboard: input.clipboard,
  };
  const send = pageSend(shared);
  // A frame Chrome could not prepare stays held: its preparation is what
  // holds its own frames and workers for the core.
  const state = protocolState(shared, input.viewport, true);
  let closed = false;
  let url = "";
  let title = "";
  // Chrome tells a target's title only now and then, so the page's own title
  // is read once its document is in and again when it finishes loading.
  const readTitle = (): void => {
    void send("Runtime.evaluate", { expression: "document.title", returnByValue: true })
      .then((answer) => {
        const value = (answer as { result?: { value?: unknown } }).result?.value;
        if (typeof value === "string" && value) title = value;
      })
      .catch(() => undefined);
  };
  let lastNav = "";
  let loading = false;
  let lastStatus: number | undefined;
  // The last document request's method, and whether the page answers a sent form.
  let documentMethod = "GET";
  let formAnswer = false;
  // Whether the page's documents load under the return's policy.
  let returned = false;
  // Whether Chrome tells the page of a certificate error before it ends the request.
  let certificatesHeard = false;
  const frames = new PageFrameIds(targetId);
  const documents = new Set<string>();
  const requestUrls = new Map<string, string>();
  const loadWaits = new Set<LoadWait>();
  const watchAgain = (): void => {
    if (state.watcher) screencast(send, state);
  };
  const stopped = (): void => {
    loading = false;
    for (const wait of [...loadWaits]) {
      loadWaits.delete(wait);
      wait.resolve(outcomeOf(wait));
    }
  };
  /**
   * Resolves when the page stops loading, with how the top frame's load
   * ended; with a bound, no later than that. A load the crewmate asked for
   * has none, as the built-in engine's has none.
   */
  const nextLoad = (bound?: number): Promise<HostLoadOutcome> =>
    new Promise((resolve) => {
      const wait: LoadWait = {
        resolve: (outcome) => {
          if (timer) clearTimeout(timer);
          resolve(outcome);
        },
      };
      const timer =
        bound === undefined
          ? undefined
          : setTimeout(() => {
              loadWaits.delete(wait);
              resolve(outcomeOf(wait));
            }, bound);
      loadWaits.add(wait);
    });

  /** A request of this page, a frame or a worker under it: the core's `allow`, then on or refused. */
  const paused = (params: Record<string, unknown>, from: string): void => {
    const request = params.request as {
      url: string;
      method: string;
      headers?: Record<string, string>;
    };
    const top = params.resourceType === "Document" && params.frameId === targetId;
    const frame = params.resourceType === "Document" && !top;
    const requestId = String(params.requestId);
    if (params.responseStatusCode !== undefined || params.responseErrorReason !== undefined) {
      answered(params, request.url, top, requestId, from);
      return;
    }
    // Every frame and worker under this page shares its top-level address.
    if (!open.allow({ url: request.url, topLevel: top, frame, ...(url ? { page: url } : {}) })) {
      void pipe
        .send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, from)
        .catch(() => undefined);
      return;
    }
    if (top) documentMethod = request.method;
    const added = open.headers?.(request.url) ?? [];
    void pipe
      .send(
        "Fetch.continueRequest",
        added.length === 0
          ? { requestId }
          : { requestId, headers: withHeaders(request.headers ?? {}, added) },
        from,
      )
      .catch(() => undefined);
  };

  /**
   * A document's answer, paused before Chrome follows it: a redirect to an
   * address only another app could open ends as aborted, which leaves the
   * page where it was, as the built-in engine's refused redirect does, and
   * the core is asked so it hears of it. Ended as blocked instead, it would
   * leave Chrome's own error page. From the page's return from the blank
   * page until new input reaches it, a page's answer gets the return's
   * policy added; every other answer goes on as it came.
   */
  const answered = (
    params: Record<string, unknown>,
    requestUrl: string,
    top: boolean,
    requestId: string,
    session: string,
  ): void => {
    const status = Number(params.responseStatusCode ?? 0);
    const headers = (params.responseHeaders ?? []) as { name: string; value: string }[];
    const location =
      status >= 300 && status < 400
        ? headers.find((header) => header.name.toLowerCase() === "location")?.value
        : undefined;
    const target = location === undefined ? undefined : resolved(location, requestUrl);
    if (target && opensAnotherApp(target)) {
      open.allow({ url: target, topLevel: top, ...(url ? { page: url } : {}) });
      void pipe
        // i18n-exempt: Chrome's protocol value, never shown
        .send("Fetch.failRequest", { requestId, errorReason: "Aborted" }, session)
        .catch(() => undefined);
      return;
    }
    if (returned && status >= 200 && location === undefined && holdsFrames(headers)) {
      void underPolicy(params, status, headers, requestId, session).catch(() =>
        pipe.send("Fetch.continueRequest", { requestId }, session).catch(() => undefined),
      );
      return;
    }
    void pipe.send("Fetch.continueRequest", { requestId }, session).catch(() => undefined);
  };

  /**
   * A page's answer with the return's policy added. Chrome keeps the
   * policies it read from an answer as it came when only its headers change
   * (`Fetch.continueResponse`), so the answer is given whole
   * (`Fetch.fulfillRequest`), which Chrome reads afresh.
   */
  const underPolicy = async (
    params: Record<string, unknown>,
    status: number,
    headers: { name: string; value: string }[],
    requestId: string,
    session: string,
  ): Promise<void> => {
    const { body, base64Encoded } = await pipe.send<{ body: string; base64Encoded: boolean }>(
      "Fetch.getResponseBody",
      { requestId },
      session,
    );
    const phrase = typeof params.responseStatusText === "string" ? params.responseStatusText : "";
    await pipe.send(
      "Fetch.fulfillRequest",
      {
        requestId,
        responseCode: status,
        ...(phrase ? { responsePhrase: phrase } : {}),
        responseHeaders: [
          ...headers.filter((header) => !RESTATED.has(header.name.toLowerCase())),
          { name: "Content-Security-Policy", value: RETURN_POLICY },
        ],
        body: base64Encoded ? body : Buffer.from(body).toString("base64"),
      },
      session,
    );
  };

  /**
   * Chrome started a move to an address only another app could open, one
   * the page's guard could not cancel, such as a frame written in the page
   * itself. The core is asked so it hears of it. When an app on this
   * computer claims the address, Chrome's question about it stops the page
   * taking input until someone answers it in Chrome's own window; a reload
   * keeps that question and a move to another document closes it, so the
   * page goes to a blank page and back, and its documents load under the
   * return's policy until new input reaches it. An ask the policy does not
   * reach comes again each time the page comes back, so this too runs once
   * until then, and never on a page that answers a sent form, which going
   * back would send again.
   */
  let recovers = true;
  const startedApp = (params: Record<string, unknown>, from: string): void => {
    const to = String(params.url ?? "");
    if (!opensAnotherApp(to)) return;
    const top = from === sessionId && params.frameId === targetId;
    open.allow({ url: to, topLevel: top, ...(url ? { page: url } : {}) });
    if (!recovers || formAnswer || !input.claims(to)) return;
    recovers = false;
    const at = url;
    setTimeout(() => {
      void recover(at).catch(() => undefined);
    }, RECOVER_AFTER_MS);
  };
  const recover = async (at: string): Promise<void> => {
    if (closed || url !== at || formAnswer) return;
    const blank = nextLoad(SETTLE_MS);
    await send("Page.navigate", { url: "about:blank" });
    await blank;
    const { currentIndex, entries } = await send<{
      currentIndex: number;
      entries: { id: number }[];
    }>("Page.getNavigationHistory");
    const back = entries[currentIndex - 1];
    if (!back || closed) return;
    returned = true;
    await send("Page.navigateToHistoryEntry", { entryId: back.id });
  };
  /** Input reached the page, so its next ask for another app is a new one. */
  const inputCame = (): void => {
    recovers = true;
    returned = false;
  };

  /**
   * A sign-in Chrome asks for: the guard's, answered with this browser's own
   * sign-in, or a site's own sign-in box, refused and told to the core.
   */
  const authRequired = (params: Record<string, unknown>, from: string): void => {
    const requestId = String(params.requestId);
    const challenge = params.authChallenge as { source?: string; origin?: string };
    const request = params.request as { url: string };
    const proxy = open.proxy;
    const guard =
      challenge.source === "Proxy" && challenge.origin === `http://${proxy.host}:${proxy.port}`;
    void pipe
      .send(
        "Fetch.continueWithAuth",
        {
          requestId,
          authChallengeResponse: guard
            ? { response: "ProvideCredentials", username: proxy.username, password: proxy.password }
            : { response: "CancelAuth" },
        },
        from,
      )
      .catch(() => undefined);
    if (challenge.source === "Server") open.onRefused({ kind: "sign-in-box", url: request.url });
  };

  /**
   * A worker runs once its requests are heard and the workers it starts are
   * held as it is; one that could not be prepared stays held, so nothing it
   * asks for skips the core. A dedicated worker's requests are heard by the
   * frame that started it, since Chrome pauses none in the worker itself.
   */
  const hold = (worker: string, dedicated = false): Promise<unknown> =>
    (dedicated ? Promise.resolve() : intercept(worker))
      .then(() =>
        pipe.send(
          "Target.setAutoAttach",
          { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
          worker,
        ),
      )
      .then(() => pipe.send("Runtime.runIfWaitingForDebugger", {}, worker));

  /** Hear a session's requests and sign-ins: this page's own, or a frame's or worker's under it. */
  const intercept = (from: string): Promise<unknown> =>
    pipe.send(
      "Fetch.enable",
      {
        handleAuthRequests: true,
        // i18n-exempt: Chrome's protocol values, never shown
        patterns: [
          { urlPattern: "*", requestStage: "Request" },
          { urlPattern: "*", resourceType: "Document", requestStage: "Response" },
        ],
      },
      from,
    );

  const message = (method: string, params: Record<string, unknown>, from: string): void => {
    if (method === "Fetch.requestPaused") {
      paused(params, from);
      return;
    }
    if (method === "Fetch.authRequired") {
      authRequired(params, from);
      return;
    }
    if (method === "Page.frameStartedNavigating") {
      startedApp(params, from);
      return;
    }
    const frame = from === sessionId ? undefined : from;
    frames.onEvent(method, params);
    if (method === "Target.attachedToTarget") {
      // A frame in another process, or a worker: its requests are asked of
      // the core too, before it runs. A frame is then prepared as the page
      // is, which holds its own frames and workers the same way; a worker
      // holds the workers it starts.
      // One whose requests could not be heard stays held.
      const child = String(params.sessionId);
      const info = params.targetInfo as { type?: string } | undefined;
      if (info?.type === "iframe") {
        void intercept(child)
          .then(() => state.frames.onEvent(method, params, frame))
          .catch(() => undefined);
      } else {
        void hold(child, info?.type === "worker").catch(() => undefined);
      }
      return;
    }
    if (method === "Target.detachedFromTarget") {
      void state.frames.onEvent(method, params, frame).catch(() => undefined);
      return;
    }
    if (protocolMessage(shared, state, method, params, frame)) {
      if (method === "Network.requestWillBeSent") {
        const request = params.request as { url: string };
        const id = String(params.requestId);
        requestUrls.set(id, request.url);
        if (params.type === "Document" && params.frameId === targetId) documents.add(id);
      } else if (method === "Network.responseReceived") {
        const id = String(params.requestId);
        if (documents.has(id)) {
          const response = params.response as { status: number };
          lastStatus = response.status > 0 ? response.status : undefined;
        }
      } else if (method === "Network.loadingFailed") {
        const id = String(params.requestId);
        const failed = String(params.errorText ?? "");
        const at = requestUrls.get(id) ?? "";
        if (!certificatesHeard && failed.startsWith("net::ERR_CERT_")) {
          open.onRefused({ kind: "certificate", url: at, code: failed });
        }
        if (documents.has(id) && params.canceled !== true) {
          for (const wait of loadWaits) wait.failed = loadCode(failed);
          // A load that failed answers a form only if it was one.
          formAnswer = documentMethod === "POST";
        }
        requestUrls.delete(id);
        documents.delete(id);
      }
      return;
    }
    // The rest is the page's own: a frame's or a worker's tells nothing more.
    if (frame) return;
    if (method === "Network.loadingFinished") {
      const id = String(params.requestId);
      requestUrls.delete(id);
      documents.delete(id);
      return;
    }
    if (method === "Page.frameStartedLoading") {
      if (params.frameId === targetId) loading = true;
      return;
    }
    if (method === "Page.frameStoppedLoading") {
      if (params.frameId === targetId) stopped();
      return;
    }
    if (method === "Page.frameNavigated") {
      const frame = params.frame as {
        id: string;
        parentId?: string;
        url: string;
        urlFragment?: string;
        unreachableUrl?: string;
      };
      if (frame.parentId || frame.id !== targetId) return;
      // Chrome's own page for a load that failed is no new document of the
      // site's: the built-in engine reports none either.
      if (frame.unreachableUrl) {
        url = frame.unreachableUrl;
        events.onLoadFailed(url);
        return;
      }
      url = `${frame.url}${frame.urlFragment ?? ""}`;
      // A redirect that changes POST to GET is an ordinary page again.
      formAnswer = documentMethod === "POST";
      // A full load is a new document even at the same address, so refs from
      // before a reload are gone.
      lastNav = url;
      events.onNavigated(url);
      watchAgain();
      return;
    }
    if (method === "Page.navigatedWithinDocument") {
      if (params.frameId !== targetId) return;
      // A same-document move is told as a move; the same address twice is one move.
      const next = String(params.url);
      url = next;
      readTitle();
      if (next === lastNav) return;
      lastNav = next;
      events.onNavigated(next);
      return;
    }
    if (method === "Page.domContentEventFired") {
      readTitle();
      return;
    }
    if (method === "Page.loadEventFired") {
      readTitle();
      watchAgain();
      return;
    }
    if (method === "Security.certificateError") {
      // Never past a certificate error: the request ends, with no page of
      // Chrome's offering to go on anyway.
      void send("Security.handleCertificateError", {
        eventId: params.eventId,
        action: "cancel",
      }).catch(() => undefined);
      const at = String(params.requestURL ?? "");
      const code = String(params.errorType ?? "ERR_CERT_INVALID");
      if ([...documents].some((id) => requestUrls.get(id) === at)) {
        for (const wait of loadWaits) wait.certificate = code;
      }
      open.onRefused({
        kind: "certificate",
        url: at,
        code: `net::${code}`,
      });
      return;
    }
    if (method === "Inspector.targetCrashed") {
      gone("crashed");
    }
  };

  const gone = (reason: string): void => {
    if (closed) return;
    closed = true;
    state.watcher = undefined;
    endAsks(state);
    stopped();
    events.onGone(reason);
  };
  const closedItself = (): void => {
    if (closed) return;
    closed = true;
    state.watcher = undefined;
    endAsks(state);
    stopped();
    events.onClosed();
  };

  // Every command that prepares the page goes now, in order, and none waits
  // for its answer: Chrome answers some only once the page runs, as a page a
  // form opened with its answer does, and the page runs only after them
  // (`run`), so each still takes effect before its first request.
  const sent: Promise<unknown>[] = [];
  const queued: ProtocolPage = {
    ...shared,
    sendTo: <T = Record<string, unknown>>(
      method: string,
      params?: Record<string, unknown>,
      to?: string,
    ): Promise<T> => {
      sent.push(shared.sendTo(method, params, to));
      return Promise.resolve({} as T);
    },
  };
  const queue = pageSend(queued);
  sent.push(intercept(sessionId));
  // A frame in another process and a worker are held until their requests are heard.
  await prepareProtocolPage(queued, state);
  void queue("Inspector.enable");
  // A certificate that does not verify comes here first, so the request ends
  // before Chrome draws its page that offers to go on anyway. A Chrome
  // without that command still never goes on: its failed load is told.
  void queue("Security.enable");
  sent.push(
    send("Security.setOverrideCertificateErrors", { override: true })
      .then(() => {
        certificatesHeard = true;
      })
      .catch(() => undefined),
  );
  const prepared = Promise.all(sent).then(() => undefined);
  // The engine waits for it once the page runs; until then a failure waits too.
  prepared.catch(() => undefined);

  const commands = protocolCommands(shared, state);
  const drawn = (): Promise<unknown> => pageDrawn(send);
  const page: HostBrowserPage = {
    cookies: input.cookies,
    storage: pageStorage(send, true, async (origin) => {
      await send("Storage.clearDataForOrigin", { origin, storageTypes: "local_storage" });
    }),
    session: pageStorage(send, false, async () => undefined),
    url: () => url,
    title: () => title,
    load: async (next) => {
      lastStatus = undefined;
      const done = nextLoad();
      let answer: { errorText?: string; loaderId?: string };
      try {
        answer = await send<{ errorText?: string; loaderId?: string }>("Page.navigate", {
          url: next,
        });
      } catch (error) {
        stopped();
        return { ok: false, code: error instanceof Error ? error.message : String(error) };
      }
      if (answer.errorText) {
        stopped();
        const outcome = await done;
        return outcome.ok ? { ok: false, code: loadCode(answer.errorText) } : outcome;
      }
      // A move within the document loads nothing.
      if (!answer.loaderId) stopped();
      const outcome = await done;
      if (!outcome.ok) return outcome;
      return lastStatus === undefined ? { ok: true } : { ok: true, status: lastStatus };
    },
    history: async (direction) => {
      const { currentIndex, entries } = await send<{
        currentIndex: number;
        entries: { id: number }[];
      }>("Page.getNavigationHistory");
      const entry = entries[direction === "back" ? currentIndex - 1 : currentIndex + 1];
      if (!entry) return { ok: false, code: "no-history" };
      const done = nextLoad(SETTLE_MS);
      await send("Page.navigateToHistoryEntry", { entryId: entry.id });
      return done;
    },
    reload: async () => {
      if (formAnswer) return { ok: false, code: FORM_RESEND };
      const done = nextLoad(SETTLE_MS);
      await send("Page.reload");
      return done;
    },
    settle: async () => {
      if (closed || !loading) return;
      await nextLoad(SETTLE_MS);
    },
    ...commands,
    capture: (options) =>
      withinCapture((signal) =>
        input.pictureFromStream
          ? streamCapture(send, state, commands.box, options, signal)
          : commands.capture(options),
      ),
    // Chrome drops a pointer event that reaches a new document before its
    // first frame, so pointer input waits for the page to draw.
    click: async (point) => {
      await drawn();
      inputCame();
      await commands.click(point);
    },
    hover: async (point) => {
      await drawn();
      await commands.hover(point);
    },
    drag: async (source, destination) => {
      await drawn();
      inputCame();
      return commands.drag(source, destination);
    },
    insertText: async (text) => {
      inputCame();
      await commands.insertText(text);
    },
    press: async (key) => {
      inputCame();
      await commands.press(key);
    },
    input: async (each, options) => {
      inputCame();
      return commands.input(each, options);
    },
    watch: (onFrame) => {
      state.watcher = onFrame;
      screencast(send, state);
      return () => {
        if (state.watcher !== onFrame) return;
        state.watcher = undefined;
        if (!closed) void send("Page.stopScreencast").catch(() => undefined);
      };
    },
    resize: async (next) => {
      if (closed) return;
      if (next.width === state.size.width && next.height === state.size.height) return;
      // Chrome's own bars take part of its window, so the page is sized, never the window.
      state.size = { width: next.width, height: next.height };
      await layOut(send, state);
      if (!closed) await restream(send, state);
    },
    revokeAsks: () => input.grants.revoke(),
    allowCopies: () => input.grants.holdWrites(),
    showWindow: input.showWindow,
    close: () => {
      if (closed) return;
      closed = true;
      state.watcher = undefined;
      endAsks(state);
      stopped();
      input.close();
    },
  };

  return {
    page,
    message,
    adopt: (worker) => {
      void hold(worker).catch(() => undefined);
    },
    info: (next) => {
      if (next.title !== undefined) title = next.title;
      // The address comes from the page's own navigation; Chrome's target
      // address fills it only before the first one.
      if (next.url !== undefined && !url) url = next.url;
    },
    gone,
    closedItself,
    hasFrame: (frameId) => frames.has(frameId),
    prepared,
    run: async () => {
      await send("Runtime.runIfWaitingForDebugger");
    },
    evaluate: async (expression) => {
      const answer = await send<{
        result?: { value?: unknown };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      }>("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      const failed = answer.exceptionDetails;
      if (failed) throw new Error(failed.exception?.description ?? failed.text ?? "script failed");
      return answer.result?.value;
    },
  };
}
