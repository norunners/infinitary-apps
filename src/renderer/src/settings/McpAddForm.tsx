import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import {
  INTEGRATION_NAME_MAX,
  INTEGRATIONS_BROWSER_SIGN_IN_WORDS,
  INTEGRATIONS_MCP_WORDS,
  type IntegrationMcpAdd,
  type IntegrationOwnApp,
  MCP_RUNS_MAX,
  mcpOwnAppReturn,
} from "@shared/integrations";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useCopyCode } from "../accounts/CopyCode";
import { Button, Input } from "../design";
import { focusWithRing } from "../design/focus";
import { useHereAs } from "../devices/useFirstMatePlace";

/**
 * Settings -> Integrations' MCP server form and its wait for the browser's
 * sign-in (docs/integrations.md, "MCP servers that sign in"), split from
 * `IntegrationsTab.tsx`, which owns where the wait shows.
 */

/** The MCP form whose connect waits on a browser sign-in: its key, its server's name and its attempt. */
export type McpFormWait = { form: number; name: string; attempt?: string };
/**
 * The attempt this window's MCP form still waits on, kept past the tab: the
 * person leaves Settings to press a card, and the card's arrival at the
 * form ends that attempt as it would with the tab still open.
 */
let mcpFormAttempt: string | undefined;

/** The attempt a form still waits on, which the form replacing it ends; it is no longer the form's. */
export function takeMcpFormAttempt(): string | undefined {
  const attempt = mcpFormAttempt;
  mcpFormAttempt = undefined;
  return attempt;
}

/**
 * Adds an MCP server that may sign in in the browser, as the form's own
 * attempt: the attempt is the form's until the answer, so a form opened in
 * its place ends it (`takeMcpFormAttempt`). Answers the new row's id, or
 * throws the home's words.
 */
export async function addSigningIn({
  server,
  app,
  attempts,
  onSigningIn,
}: {
  server: IntegrationMcpAdd;
  app: IntegrationOwnApp | null;
  attempts: boolean;
  onSigningIn: (attempt: Omit<McpFormWait, "form"> | null) => void;
}): Promise<string> {
  const attempt = attempts ? crypto.randomUUID() : undefined;
  mcpFormAttempt = attempt;
  onSigningIn({ name: server.name.trim(), ...(attempt ? { attempt } : {}) });
  try {
    const { id } = await window.infinitary.integrations.addMcp(server, {
      signIn: true,
      ...(attempt ? { attempt } : {}),
      ...(app ? { app } : {}),
    });
    return id;
  } finally {
    if (mcpFormAttempt === attempt) mcpFormAttempt = undefined;
    onSigningIn(null);
  }
}

const TOO_LONG_STYLE = { fontSize: "var(--text-sm)", color: "var(--danger)" } as const;

/**
 * The form that adds an MCP server: its name and what it runs. Connect
 * hands both to the core, which starts the server, reads its tools and
 * answers the new row - or says, in the status line, why it could not.
 */
export function McpAddForm({
  preset,
  attempts,
  ownApps,
  waiting,
  onSigningIn,
  onAdded,
  onCancel,
}: {
  /** The server it opens with, and whether it connects at once (a pick). */
  preset: { server: IntegrationMcpAdd; go: boolean } | null;
  /** The home names a sign-in's attempt, so each connect makes its own. */
  attempts: boolean;
  /** The home takes the person's own app for a sign-in (the `mcp-own-app` contract change). */
  ownApps: boolean;
  /** The sign-in its connect waits on, which takes the place of Connect and Cancel. */
  waiting: ReactNode;
  /** Its connect may wait for the browser's sign-in, from start (the server's name and attempt) to answer (null). */
  onSigningIn: (attempt: Omit<McpFormWait, "form"> | null) => void;
  onAdded: (id: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(preset?.server.name ?? "");
  const [runs, setRuns] = useState(preset?.server.runs ?? "");
  const [connecting, setConnecting] = useState(false);
  const [problem, setProblem] = useState("");
  const [ownApp, setOwnApp] = useState<{ clientId: string; clientSecret: string } | null>(null);
  const ids = useId();
  const here = useHereAs();
  // The core's own limits, said under their field before Connect can send.
  const nameTooLong = name.trim().length > INTEGRATION_NAME_MAX;
  const runsTooLong = runs.trim().length > MCP_RUNS_MAX;
  // Only a server at an address signs in, so only it may take the person's own app.
  const atAddress = /^https?:\/\//i.test(runs.trim());
  const app = ownApps && atAddress && ownApp ? ownApp : null;
  const ready =
    name.trim() !== "" &&
    runs.trim() !== "" &&
    !nameTooLong &&
    !runsTooLong &&
    (app === null || app.clientId.trim() !== "");
  const connect = async () => {
    if (!ready || connecting) return;
    setConnecting(true);
    setProblem("");
    try {
      onAdded(
        await addSigningIn({
          server: { name, runs },
          app: app && {
            clientId: app.clientId.trim(),
            ...(app.clientSecret ? { clientSecret: app.clientSecret } : {}),
          },
          attempts,
          onSigningIn,
        }),
      );
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setConnecting(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void connect();
  };
  // A pick connects as it opens; the form stays, saying why if it cannot.
  const picked = useRef(preset?.go === true);
  useEffect(() => {
    if (!picked.current) return;
    picked.current = false;
    void connect();
  });
  return (
    <form
      className="fm-connect-aside fm-forges-aside"
      data-integration-mcp-form=""
      aria-label={INTEGRATIONS_MCP_WORDS.title}
      onSubmit={submit}
    >
      <div className="fm-forges-field">
        <label htmlFor={`${ids}-name`}>{INTEGRATIONS_MCP_WORDS.name}</label>
        <Input
          id={`${ids}-name`}
          value={name}
          placeholder={INTEGRATIONS_MCP_WORDS.namePlaceholder}
          autoComplete="off"
          autoFocus={!preset?.go}
          aria-invalid={nameTooLong || undefined}
          aria-describedby={nameTooLong ? `${ids}-name-long` : undefined}
          onChange={(event) => setName(event.target.value)}
        />
        {nameTooLong && (
          <span id={`${ids}-name-long`} data-integration-mcp-too-long="name" style={TOO_LONG_STYLE}>
            {m.integrationsMcpNameTooLong({ max: formatNumber(INTEGRATION_NAME_MAX) })}
          </span>
        )}
      </div>
      <div className="fm-forges-field">
        <label htmlFor={`${ids}-runs`}>{INTEGRATIONS_MCP_WORDS.runs}</label>
        <Input
          mono
          id={`${ids}-runs`}
          value={runs}
          placeholder={INTEGRATIONS_MCP_WORDS.runsPlaceholder}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={runsTooLong || undefined}
          aria-describedby={runsTooLong ? `${ids}-runs-long ${ids}-hint` : `${ids}-hint`}
          onChange={(event) => setRuns(event.target.value)}
        />
        {runsTooLong && (
          <span id={`${ids}-runs-long`} data-integration-mcp-too-long="runs" style={TOO_LONG_STYLE}>
            {m.integrationsMcpRunsTooLong({ max: formatNumber(MCP_RUNS_MAX) })}
          </span>
        )}
      </div>
      <div id={`${ids}-hint`} style={{ fontSize: "var(--text-sm)", color: "var(--fg-3)" }}>
        {here(INTEGRATIONS_MCP_WORDS.runsHint)}
      </div>
      {ownApps && atAddress && (
        <McpOwnAppFields app={ownApp} onChange={setOwnApp} disabled={connecting} />
      )}
      <span
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-integration-mcp-problem=""
        style={{ display: "block", fontSize: "var(--text-sm)", color: "var(--danger)" }}
      >
        {problem}
      </span>
      {waiting || (
        <div className="fm-forges-aside-actions">
          <Button
            type="submit"
            variant="primary"
            size="sm"
            pending={connecting}
            pendingLabel={INTEGRATIONS_MCP_WORDS.connecting}
            disabled={!ready}
          >
            {INTEGRATIONS_MCP_WORDS.connect}
          </Button>
          <Button variant="ghost" size="sm" disabled={connecting} onClick={onCancel}>
            {INTEGRATIONS_MCP_WORDS.cancel}
          </Button>
        </div>
      )}
    </form>
  );
}

/**
 * An MCP server's sign-in waiting for the person's browser: finish there,
 * the page's address, and the page again or Cancel. Its first button takes
 * the keyboard, since what had it is now pending.
 */
export function McpSignInWait({
  signingIn,
  onAgain,
  onCancel,
}: {
  signingIn: { name: string; page: string };
  onAgain: () => void;
  onCancel: () => void;
}) {
  const again = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (again.current) focusWithRing(again.current);
  }, []);
  let host = signingIn.page;
  try {
    host = new URL(signingIn.page).host;
  } catch {}
  return (
    <div data-integration-mcp-signing-in={signingIn.name}>
      <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
        {INTEGRATIONS_BROWSER_SIGN_IN_WORDS.waiting(signingIn.name)}{" "}
        {m.integrationsSignInPageAt({ host })}
      </div>
      <div className="fm-forges-aside-actions">
        <Button ref={again} variant="secondary" size="sm" onClick={onAgain}>
          {INTEGRATIONS_BROWSER_SIGN_IN_WORDS.again}
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {INTEGRATIONS_BROWSER_SIGN_IN_WORDS.cancel}
        </Button>
      </div>
    </div>
  );
}

/**
 * The person's own app, for a server that lets no app register itself
 * (docs/integrations.md, "An app of your own"): a button opens the address
 * to register with the app, with Copy, and its ID and secret, which only
 * Connect sends; the home keeps the secret in Secrets. Closed, it sends none.
 */
function McpOwnAppFields({
  app,
  onChange,
  disabled,
}: {
  app: { clientId: string; clientSecret: string } | null;
  onChange: (app: { clientId: string; clientSecret: string } | null) => void;
  disabled: boolean;
}) {
  const ids = useId();
  const address = mcpOwnAppReturn();
  const copying = useCopyCode(address, true, { copied: m.integrationsMcpOwnAppCopied() });
  return (
    <div data-integration-mcp-own-app="">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={app !== null}
        aria-controls={`${ids}-fields`}
        disabled={disabled}
        onClick={() => onChange(app ? null : { clientId: "", clientSecret: "" })}
      >
        {m.integrationsMcpOwnApp()}
      </Button>
      {app && (
        <div id={`${ids}-fields`} style={{ display: "grid", gap: "var(--space-2)" }}>
          <div id={`${ids}-hint`} style={{ fontSize: "var(--text-sm)", color: "var(--fg-3)" }}>
            {m.integrationsMcpOwnAppHint()}
          </div>
          <div className="fm-forges-field">
            <span style={{ fontSize: "var(--text-xs)", color: "var(--fg-2)" }}>
              {m.integrationsMcpOwnAppReturn()}
            </span>
            <div>
              <code className="inf-mono" data-integration-mcp-own-app-return="">
                {address}
              </code>
              <Button
                variant="secondary"
                size="sm"
                pending={copying.state === "copying"}
                style={{ marginInlineStart: "var(--space-2)" }}
                onClick={() => void copying.copy()}
              >
                {m.integrationsMcpOwnAppCopy()}
              </Button>
              {copying.status}
            </div>
          </div>
          <div className="fm-forges-field">
            <label htmlFor={`${ids}-id`}>{m.integrationsMcpOwnAppId()}</label>
            <Input
              mono
              id={`${ids}-id`}
              value={app.clientId}
              autoComplete="off"
              spellCheck={false}
              aria-required
              aria-describedby={`${ids}-hint`}
              disabled={disabled}
              onChange={(event) => onChange({ ...app, clientId: event.target.value })}
            />
          </div>
          <div className="fm-forges-field">
            <label htmlFor={`${ids}-secret`}>{m.integrationsMcpOwnAppSecret()}</label>
            <Input
              mono
              id={`${ids}-secret`}
              type="password"
              value={app.clientSecret}
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
              onChange={(event) => onChange({ ...app, clientSecret: event.target.value })}
            />
          </div>
        </div>
      )}
    </div>
  );
}
