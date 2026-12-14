import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { INTEGRATION_NAME_MAX } from "@shared/integrations";
import { SLACK_MCP_ADDRESS, SLACK_NAME, slackCreateAppPage } from "@shared/slack";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button, Input } from "../design";
import { addSigningIn, type McpFormWait } from "./McpAddForm";

/**
 * Slack's guided setup (docs/integrations.md, "Slack"): Slack's page that
 * makes an app opens filled in from the manifest, the person creates it in
 * their workspace and pastes its Client ID and Client Secret here, and
 * Connect adds Slack's MCP server with that app, which opens Slack's
 * sign-in in the browser. The secret goes only to the home, which keeps it
 * in Secrets. The name field lets a second workspace take a name of its own.
 */
export function SlackSetup({
  name: named,
  attempts,
  waiting,
  onSigningIn,
  onAdded,
  onCancel,
}: {
  /** The name a card asked for, or none for Slack's own. */
  name: string | undefined;
  /** The home names a sign-in's attempt, so each connect makes its own. */
  attempts: boolean;
  /** The sign-in its connect waits on, which takes the place of Connect and Cancel. */
  waiting: ReactNode;
  onSigningIn: (attempt: Omit<McpFormWait, "form"> | null) => void;
  onAdded: (id: string) => void;
  onCancel: () => void;
}) {
  const ids = useId();
  const box = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(named || SLACK_NAME);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    box.current?.focus();
  }, []);
  const nameTooLong = name.trim().length > INTEGRATION_NAME_MAX;
  const ready =
    name.trim() !== "" && !nameTooLong && clientId.trim() !== "" && clientSecret.trim() !== "";

  const connect = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || connecting) return;
    setConnecting(true);
    setProblem("");
    try {
      onAdded(
        await addSigningIn({
          server: { name, runs: SLACK_MCP_ADDRESS },
          app: { clientId: clientId.trim(), clientSecret: clientSecret.trim() },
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

  return (
    <div className="fm-connect-aside fm-forges-aside">
      <form
        ref={box}
        tabIndex={-1}
        className="fm-integrations-notice"
        data-integration-slack-setup=""
        aria-labelledby={`${ids}-title`}
        onSubmit={(event) => void connect(event)}
      >
        <div id={`${ids}-title`} className="fm-integrations-notice-title">
          {m.integrationsSlackSetupTitle()}
        </div>
        <p className="fm-integrations-notice-lead">{m.integrationsSlackSetupLead()}</p>
        <ol className="fm-integrations-setup-steps">
          <li>
            <p>{m.integrationsSlackSetupStepPage()}</p>
            <div className="fm-forges-aside-actions">
              <Button
                variant="secondary"
                size="sm"
                data-integration-slack-page=""
                onClick={() => void window.infinitary.app.openExternal(slackCreateAppPage())}
              >
                {m.integrationsSlackSetupOpenPage()}
              </Button>
            </div>
          </li>
          <li>
            <p>{m.integrationsSlackSetupStepAdmin()}</p>
          </li>
          <li>
            <p>{m.integrationsSlackSetupStepCopy()}</p>
            <div className="fm-forges-field">
              <label htmlFor={`${ids}-id`}>{m.integrationsSlackSetupClientId()}</label>
              <Input
                mono
                id={`${ids}-id`}
                value={clientId}
                autoComplete="off"
                spellCheck={false}
                aria-required
                disabled={connecting}
                data-integration-slack-client-id=""
                onChange={(event) => setClientId(event.target.value)}
              />
            </div>
            <div className="fm-forges-field">
              <label htmlFor={`${ids}-secret`}>{m.integrationsSlackSetupClientSecret()}</label>
              <Input
                mono
                id={`${ids}-secret`}
                type="password"
                value={clientSecret}
                autoComplete="off"
                spellCheck={false}
                aria-required
                disabled={connecting}
                data-integration-slack-client-secret=""
                onChange={(event) => setClientSecret(event.target.value)}
              />
            </div>
            <div className="fm-forges-field">
              <label htmlFor={`${ids}-name`}>{m.integrationsSlackSetupName()}</label>
              <Input
                id={`${ids}-name`}
                value={name}
                autoComplete="off"
                disabled={connecting}
                aria-invalid={nameTooLong || undefined}
                aria-describedby={nameTooLong ? `${ids}-name-long` : undefined}
                onChange={(event) => setName(event.target.value)}
              />
              {nameTooLong && (
                <span
                  id={`${ids}-name-long`}
                  style={{ fontSize: "var(--text-sm)", color: "var(--danger)" }}
                >
                  {m.integrationsMcpNameTooLong({ max: formatNumber(INTEGRATION_NAME_MAX) })}
                </span>
              )}
            </div>
          </li>
          <li>
            <p>{m.integrationsSlackSetupStepConnect()}</p>
          </li>
        </ol>
        <span
          role="alert"
          data-integration-slack-problem=""
          className="fm-integrations-setup-problem"
        >
          {problem}
        </span>
        <p className="fm-integrations-notice-closing">{m.integrationsSlackSetupStays()}</p>
        {waiting || (
          <div className="fm-forges-aside-actions">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              pending={connecting}
              pendingLabel={m.integrationsSlackSetupConnecting()}
              disabled={!ready}
            >
              {m.integrationsSlackSetupConnect()}
            </Button>
            <Button variant="ghost" size="sm" disabled={connecting} onClick={onCancel}>
              {m.integrationsSignInCancel()}
            </Button>
          </div>
        )}
      </form>
    </div>
  );
}
