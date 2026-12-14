import { hereAs } from "@shared/deviceNames";
import { hostOfAddress, kindByName } from "@shared/forge";
import {
  changeRequestHostAt,
  isServerIntegration,
  keyFormStartHost,
  serverIntegrationHost,
} from "@shared/forgeKinds";
import {
  FORGE_BROWSER_WORDS,
  FORGE_SECTION_WORDS,
  type ForgeCliSignInResult,
  type ForgeHostView,
  type ForgeKeySignIn,
  type ForgeKeySignInResult,
  type ForgeServerView,
  type ForgeSignInView,
  type ForgesView,
  forgeAddressExample,
  forgeKeyIntro,
  forgeKeyPage,
  forgeKeyPlace,
  forgeKeyProblemText,
  forgeKeyScopesText,
  GITHUB_ENTERPRISE,
  GITLAB,
  SERVER_VIEWS,
} from "@shared/forges";
import * as m from "@shared/i18n/messages.generated";
import { INTEGRATIONS_SIGN_IN_HOST, integrationHostArrival } from "@shared/integrations";
import { type FormEvent, useCallback, useEffect, useId, useState } from "react";
import { SignInStep } from "../accounts/SignInStep";
import { forgeFlow } from "../accounts/signInFlow";
import { useShellStore } from "../app/store";
import { Button, Input, type InputProps, type StatusDotTone } from "../design";
import { useHereAs } from "../devices/useFirstMatePlace";
import { ForgeBrowserAside } from "./ForgeBrowserAside";
import { landOnForge } from "./forgeLanding";
import { GitHubCliLine } from "./GitHubCliLine";
import "../accounts/connectChips.css";
import "./forges.css";

/**
 * The shared host sign-in forms Settings -> Integrations draws (INF-1007
 * direction A): host chips, the key and browser asides, and the device-code
 * aside. Settings -> Projects holds no sign-in; each other computer's own
 * GitHub row is in Integrations too (`DeviceForgeRows.tsx`).
 */

/** The add chip's plus, shared with Settings -> Integrations' MCP server chip. */
export const plusIcon = (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M5 12h14M12 5v14" />
  </svg>
);

const EMPTY_VIEW: ForgesView = { signIns: [], hosts: [], flow: null, ended: null };

export function forgeRowView(signIn: Pick<ForgeSignInView, "state" | "name">): {
  tone: StatusDotTone;
  label: string;
  reauth: boolean;
} {
  switch (signIn.state) {
    case "ok":
      return { tone: "ok", label: m.settingsForgeSignedIn(), reauth: false };
    case "needs_reauth":
      return { tone: "danger", label: m.settingsForgeSignInAgainState(), reauth: true };
    case "unavailable":
      return {
        tone: "ring",
        label: m.settingsForgeSignedInUnreachable({ host: signIn.name }),
        reauth: false,
      };
    default:
      return { tone: "ring", label: m.settingsForgeSignedInChecking(), reauth: false };
  }
}

/** Server sign-in setup on screen: the host it is for ("" for a new address) and the kind of server. */
export type KeyForm = { host: string; server: ForgeServerView; method?: "key" };

/**
 * The host forms other than github.com, whose device-code flow the
 * Integrations tab draws directly.
 */
export function withoutIntegrationHost(view: ForgesView): ForgesView {
  const other = (host: string) => host !== INTEGRATIONS_SIGN_IN_HOST;
  return {
    ...view,
    signIns: view.signIns.filter((row) => other(row.host)),
    hosts: view.hosts.filter((row) => other(row.host)),
    flow: view.flow && other(view.flow.host) ? view.flow : null,
    ended: view.ended && other(view.ended.host) ? view.ended : null,
  };
}

/** Host chips and their original sign-in forms, now owned by Integrations. */
export function useForgeHostSignIn() {
  const [whole, setView] = useState<ForgesView>(EMPTY_VIEW);
  const view = withoutIntegrationHost(whole);
  const [loaded, setLoaded] = useState(false);
  const [starting, setStarting] = useState<string | null>(null);
  const [keyForm, setKeyForm] = useState<KeyForm | null>(null);
  const pending = useShellStore((s) => s.pendingForgeSignIn);

  useEffect(() => {
    let live = true;
    void window.infinitary.forges.list().then((next) => {
      if (!live) return;
      setView(next);
      setLoaded(true);
    });
    const off = window.infinitary.forges.onChange(setView);
    return () => {
      live = false;
      off();
    };
  }, []);

  const signIn = useCallback((host: string) => {
    setKeyForm(null);
    setStarting(host);
    void window.infinitary.forges
      .signIn(host)
      .catch(() => undefined)
      .finally(() => setStarting((current) => (current === host ? null : current)));
  }, []);

  // Opening server setup (browser registration or a key) ends a code on screen.
  const openKeyForm = useCallback((form: KeyForm) => {
    void window.infinitary.forges.cancel();
    setKeyForm(form);
  }, []);

  // A card's "Sign in to GitHub" lands here with the sign-in to start, so
  // the code - or, for a host on the person's own server, its key form - is
  // on screen when the section opens.
  useEffect(() => {
    if (!pending || !loaded || pending === "github.com" || pending === "google") return;
    useShellStore.getState().clearPendingForgeSignIn();
    landOnForge({ host: pending });
    if (isServerIntegration(pending)) {
      const { kind } = serverIntegrationHost(pending);
      openKeyForm({ host: keyFormStartHost(kind), server: SERVER_VIEWS[kind] });
      return;
    }
    const arrival = integrationHostArrival(pending);
    if (arrival) {
      openKeyForm({ host: arrival.host, server: SERVER_VIEWS[arrival.kind] });
      return;
    }
    const known = [...view.hosts, ...view.signIns].find((entry) => entry.host === pending);
    // A sign-in through GitHub CLI is signed in again in GitHub CLI; its row says so.
    if (view.signIns.some((entry) => entry.host === pending && entry.way === "cli")) return;
    if (view.hosts.some((entry) => entry.host === pending && !entry.server)) signIn(pending);
    else
      openKeyForm({
        host: pending,
        server: known?.server ?? view.servers?.[0] ?? GITHUB_ENTERPRISE,
      });
  }, [pending, loaded, view, signIn, openKeyForm]);

  const signedIn = new Set(view.signIns.map((row) => row.host));
  const flowHost = (view.flow ?? view.ended)?.host;
  const chips = view.hosts.filter((host) => !signedIn.has(host.host));
  const servers = (view.servers ?? []).filter(
    (server) =>
      !chips.some((host) => host.server?.kind === server.kind && host.name === server.name),
  );
  const flowUnderRow = (host: string) =>
    !keyForm && (view.flow?.host === host || view.ended?.host === host);
  const keyUnderRow = (host: string) => keyForm !== null && keyForm.host === host;
  const keyAside =
    keyForm &&
    (keyForm.server.browser && keyForm.method !== "key" ? (
      <ForgeBrowserAside
        key={`browser:${keyForm.host}`}
        address={keyForm.host}
        applicationId={view.signIns.find((row) => row.host === keyForm.host)?.applicationId}
        server={keyForm.server}
        ended={view.ended}
        onDone={() => setKeyForm(null)}
        onKey={(host) => setKeyForm({ ...keyForm, host, method: "key" })}
        onCancel={() => {
          void window.infinitary.forges.cancel();
          setKeyForm(null);
        }}
      />
    ) : (
      <KeyAside
        key={`${keyForm.server.kind}:${keyForm.host}`}
        form={keyForm}
        githubCli={whole.githubCli === true && keyForm.server.kind === "github"}
        onDone={() => setKeyForm(null)}
        onBrowser={
          keyForm.server.browser
            ? (host) => setKeyForm({ host, server: keyForm.server })
            : undefined
        }
        onCancel={() => setKeyForm(null)}
      />
    ));

  const flowInFoot = !keyForm && flowHost !== undefined && !signedIn.has(flowHost);
  const keyInFoot = keyForm !== null && !signedIn.has(keyForm.host);
  return {
    /** Whether any host is left to add, so the foot draws its chips. */
    hasChips: chips.length + servers.length > 0,
    /** Whether a code or key form for a host not yet signed in draws in the foot. */
    footOpen: flowInFoot || keyInFoot,
    connect: (host: string) => {
      const known = [...view.hosts, ...view.signIns].find((entry) => entry.host === host);
      openKeyForm({
        host,
        server: known?.server ?? SERVER_VIEWS[changeRequestHostAt(host)?.kind ?? "github"],
      });
    },
    asideFor: (host: string) => (
      <>
        {flowUnderRow(host) && <ForgeSignInStep view={view} onRetry={signIn} />}
        {keyUnderRow(host) && keyAside}
      </>
    ),
    chips: (
      <>
        {[
          ...chips.map((host) => ({
            kind: host.server?.kind ?? kindByName(host.host),
            chip: (
              <HostChip
                key={host.host}
                host={host}
                busy={starting === host.host || view.flow?.host === host.host}
                onConnect={() => openKeyForm({ host: host.host, server: host.server ?? GITLAB })}
              />
            ),
          })),
          ...servers.map((server) => ({
            kind: server.kind,
            chip: (
              <HostChip
                key={server.kind}
                host={{ host: "", name: server.name }}
                busy={false}
                onConnect={() => openKeyForm({ host: "", server })}
              />
            ),
          })),
        ]
          .sort((a, b) => forgeChipRank(a.kind) - forgeChipRank(b.kind))
          .map((entry) => entry.chip)}
      </>
    ),
    foot: (
      <>
        {flowInFoot && <ForgeSignInStep view={view} onRetry={signIn} />}
        {keyInFoot && keyAside}
      </>
    ),
  };
}

/** The order every computer's chips come in, by the kind they sign in to: GitHub's, then GitLab, then Bitbucket. */
const FORGE_CHIP_ORDER: readonly string[] = ["github", "gitlab", "bitbucket"];

export function forgeChipRank(kind: string | undefined): number {
  const at = FORGE_CHIP_ORDER.indexOf(kind ?? "");
  return at === -1 ? FORGE_CHIP_ORDER.length : at;
}

export function HostChip({
  host,
  busy,
  onConnect,
  label = m.settingsForgeSignInTo({ host: host.name }),
  chip = host.host || host.name,
}: {
  host: ForgeHostView;
  busy: boolean;
  onConnect: () => void;
  /** The spoken name, when the chip's own words leave out which computer it signs in on. */
  label?: string;
  /** Its data-forge-chip mark, when one host's chip draws in more than one computer's group. */
  chip?: string;
}) {
  return (
    <button
      type="button"
      className="fm-connect-chip"
      data-forge-chip={chip}
      aria-label={label}
      title={label}
      disabled={busy}
      onClick={onConnect}
    >
      {plusIcon}
      <span>{busy ? m.settingsForgeConnecting() : host.name}</span>
    </button>
  );
}

/**
 * The key sign-in for a host on the person's own server: its address (filled
 * in for a host the app knows), a button that opens the host's page where
 * the person makes a key, and the key itself, masked. Sign in hands both to
 * the core, which asks the host who the key is before keeping it; the key
 * field clears either way, and what went wrong reads in the status line.
 */
export function KeyAside({
  form,
  githubCli,
  onDone,
  onCancel,
  onBrowser,
  computer,
}: {
  form: KeyForm;
  /** GitHub CLI is where the key is kept and the server is GitHub Enterprise: offer its sign-in. */
  githubCli: boolean;
  onDone: () => void;
  onCancel: () => void;
  onBrowser?: ((address: string) => void) | undefined;
  /**
   * A computer that runs work the key is kept on instead of this one
   * (docs/forge.md, "A computer's own sign-in"): its name in the words, and
   * its own orders for the key and for its own GitHub CLI.
   */
  computer?: {
    who: string;
    where: string;
    signIn: (input: ForgeKeySignIn) => Promise<ForgeKeySignInResult>;
    cli: (host: string) => Promise<ForgeCliSignInResult>;
  };
}) {
  const [address, setAddress] = useState(form.host);
  const [key, setKey] = useState("");
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState("");
  const ids = useId();
  const hereAsThis = useHereAs();
  const here = computer ? (text: string) => hereAs(text, computer.who) : hereAsThis;
  const host = hostOfAddress(address);
  // The scopes a key needs where its page cannot tick them (Bitbucket's API
  // token), or a Bitbucket Data Center token's permissions.
  const scopes = forgeKeyScopesText(form.server.kind, host);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!host || !key.trim() || checking) return;
    setChecking(true);
    setProblem("");
    try {
      const input = { kind: form.server.kind, address, key };
      const result = await (computer
        ? computer.signIn(input)
        : window.infinitary.forges.signInWithKey(input));
      setKey("");
      if (result.ok) onDone();
      else setProblem(forgeKeyProblemText(result.problem, result.host, form.server));
    } catch {
      setProblem(FORGE_SECTION_WORDS.keyFailed);
    } finally {
      setChecking(false);
    }
  };
  return (
    <form
      className="fm-connect-aside fm-forges-aside"
      data-forge-key-form={form.host || form.server.kind}
      aria-label={m.settingsForgeSignInTo({ host: form.host || form.server.name })}
      onSubmit={(event) => void submit(event)}
    >
      <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
        {here(forgeKeyIntro(host, form.server))}
      </div>
      {scopes && (
        <div
          data-forge-key-scopes=""
          style={{ fontSize: "var(--text-sm)", color: "var(--fg-3)", overflowWrap: "anywhere" }}
        >
          {scopes}
        </div>
      )}
      <div className="fm-forges-field">
        <label htmlFor={`${ids}-address`}>{FORGE_SECTION_WORDS.address}</label>
        <KeyFormInput
          id={`${ids}-address`}
          value={address}
          placeholder={forgeAddressExample(form.server.kind)}
          autoComplete="off"
          spellCheck={false}
          autoFocus={!form.host}
          onChange={(event) => setAddress(event.target.value)}
        />
      </div>
      <div className="fm-forges-aside-actions">
        <Button
          variant="secondary"
          size="sm"
          disabled={!host}
          onClick={() =>
            host && void window.infinitary.app.openExternal(forgeKeyPage(form.server.kind, host))
          }
        >
          {m.settingsForgeMakeKey({
            host: host ? forgeKeyPlace(form.server.kind, host) : form.server.name,
          })}
        </Button>
      </div>
      <div className="fm-forges-field">
        <label htmlFor={`${ids}-key`}>{FORGE_SECTION_WORDS.key}</label>
        <KeyFormInput
          id={`${ids}-key`}
          type="password"
          value={key}
          autoComplete="off"
          spellCheck={false}
          autoFocus={!!form.host}
          onChange={(event) => setKey(event.target.value)}
        />
      </div>
      <span
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-forge-key-problem=""
        style={{ display: "block", fontSize: "var(--text-sm)", color: "var(--danger)" }}
      >
        {problem}
      </span>
      <div className="fm-forges-aside-actions">
        <Button
          type="submit"
          variant="primary"
          size="sm"
          pending={checking}
          pendingLabel={m.settingsForgeChecking()}
          disabled={!host || !key.trim()}
        >
          {m.settingsForgeSignIn()}
        </Button>
        {onBrowser && (
          <Button
            variant="secondary"
            size="sm"
            disabled={checking}
            onClick={() => onBrowser(address)}
          >
            {FORGE_BROWSER_WORDS.useBrowser}
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {m.settingsForgeCancel()}
        </Button>
      </div>
      {githubCli && host && (
        <GitHubCliLine
          address={host}
          onDone={onDone}
          {...(computer ? { where: computer.where, ask: () => computer.cli(host) } : {})}
        />
      )}
    </form>
  );
}

function KeyFormInput(props: InputProps) {
  return <Input mono {...props} />;
}

/**
 * This computer's own sign-in where projects live, drawn by the one sign-in
 * step (`SignInStep`): its code with Copy code and the button that copies it
 * and opens the host, then a code that ran out (New code) or a host that did
 * not answer (Try again). GitHub CLI's sign-in sits under a GitHub code.
 */
export function ForgeSignInStep({
  view,
  onRetry,
  githubCli = false,
}: {
  view: ForgesView;
  onRetry: (host: string) => void;
  /** Offer GitHub CLI's sign-in under the code: a GitHub host, with GitHub CLI on this computer. */
  githubCli?: boolean;
}) {
  const name = (host: string) =>
    view.hosts.find((entry) => entry.host === host)?.name ??
    view.signIns.find((entry) => entry.host === host)?.name ??
    host;
  const step = forgeFlow(view, (host) => m.settingsForgeUnreachable({ host: name(host) }));
  if (!step) return null;
  const host = step.providerId;
  return (
    <SignInStep
      flow={step}
      providerName={name(host)}
      page={name(host)}
      onAnswer={() => {}}
      onCancel={() => void window.infinitary.forges.cancel()}
      onNewCode={() => onRetry(host)}
      onRetry={() => onRetry(host)}
    >
      {githubCli && <GitHubCliLine address={host} />}
    </SignInStep>
  );
}
