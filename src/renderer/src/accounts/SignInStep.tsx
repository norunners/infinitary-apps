import * as m from "@shared/i18n/messages.generated";
import {
  CLAUDE_PROVIDER_ID,
  CODE_STEP_WORDS,
  catalogEntry,
  githubEnterpriseHost,
} from "@shared/providers";
import { returnsToLoopback, type SignInPlace } from "@shared/signIns";
import type React from "react";
import { useId, useState } from "react";
import { Button, Input } from "../design";
import { useFirstMatePlace } from "../devices/useFirstMatePlace";
import { AuthPromptPanel } from "./ConnectChips";
import { CopyCodeButton, useCopyCode } from "./CopyCode";
import type { SignInView } from "./signInFlow";

/**
 * One sign-in's step, wherever it runs (INF-8661's plan, part 5; design
 * skill `components/core/ConnectChips` and `components/devices/SignInOnAMac`):
 * the code to read with Copy code and the button that copies it and opens
 * the page, a choice, what to type or paste back, then how it ended - the
 * code ran out (New code), it failed, or it signs in where it runs. It sits
 * under the row or foot that started it, the chip on the first-run stage
 * framed.
 *
 * `place` names a computer that runs work the sign-in runs on: its title,
 * the line that it finishes the sign-in itself, and the paste-back step,
 * whose words say where what is typed goes, once. Absent, it runs here.
 */
export function SignInStep({
  flow,
  providerName,
  place,
  page,
  onAnswer,
  onCancel,
  onNewCode,
  onRetry,
  onClose,
  enterprise,
  framed = false,
  children,
}: {
  flow: SignInView;
  /** The provider's or host's name, as its row names it. */
  providerName: string;
  place?: Pick<SignInPlace, "where" | "who"> & { onThisMac?: boolean };
  /** The page a code is entered on, where the catalog names none (a host where projects live). */
  page?: string;
  onAnswer: (value: string | null) => void;
  /** Stops the sign-in. */
  onCancel: () => void;
  /** Starts it again for a new code, after its code ran out. */
  onNewCode?: () => void;
  /** Starts it again after it failed; absent, the step offers no Try again. */
  onRetry?: () => void;
  /** Leaves an ended step; absent where its end stays until the next start. */
  onClose?: () => void;
  /** The Use GitHub Enterprise row, on a new Copilot account's code step here. */
  enterprise?: EnterpriseChoice;
  framed?: boolean;
  /** Another way in under the code, such as GitHub CLI's sign-in. */
  children?: React.ReactNode;
}) {
  const body = (
    <StepBody
      flow={flow}
      providerName={providerName}
      {...(place ? { place } : {})}
      {...(page ? { page } : {})}
      onAnswer={onAnswer}
      onCancel={onCancel}
      {...(onNewCode ? { onNewCode } : {})}
      {...(onRetry ? { onRetry } : {})}
      {...(onClose ? { onClose } : {})}
      {...(enterprise ? { enterprise } : {})}
    >
      {children}
    </StepBody>
  );
  const titled = place ? (
    <div
      className="fm-connect-aside fm-sign-in-step"
      data-sign-in-step={flow.providerId}
      data-sign-in-there=""
    >
      <div className="fm-sign-in-step-title">
        {m.settingsDevicesSignInsTitle({ provider: providerName, where: place.where })}
      </div>
      {body}
    </div>
  ) : (
    <div className="fm-connect-aside fm-sign-in-step" data-sign-in-step={flow.providerId}>
      {body}
    </div>
  );
  return framed ? (
    <div className="fm-connect-aside-frame" data-connect-aside="">
      {titled}
    </div>
  ) : (
    titled
  );
}

function StepBody({
  flow,
  providerName,
  place,
  page,
  onAnswer,
  onCancel,
  onNewCode,
  onRetry,
  onClose,
  enterprise,
  children,
}: {
  flow: SignInView;
  providerName: string;
  place?: Pick<SignInPlace, "where" | "who"> & { onThisMac?: boolean };
  page?: string;
  onAnswer: (value: string | null) => void;
  onCancel: () => void;
  onNewCode?: () => void;
  onRetry?: () => void;
  onClose?: () => void;
  enterprise?: EnterpriseChoice;
  children?: React.ReactNode;
}) {
  const { notice, prompt, ended } = flow;
  const here = useFirstMatePlace().This;
  const close = onClose ? (
    <Button variant="ghost" size="sm" onClick={onClose}>
      {ended?.expired ? m.accountsConnectCancel() : m.settingsDevicesDone()}
    </Button>
  ) : null;
  if (ended?.outcome === "signs-in-there" && place) {
    return (
      <>
        <div className="fm-sign-in-step-line">
          {m.settingsDevicesSignInsClaudeCode({ where: place.where })}
        </div>
        <div className="fm-code-step-actions">{close}</div>
      </>
    );
  }
  if (ended?.expired) {
    return (
      <div className="fm-code-step" data-code-expired={flow.providerId}>
        <div className="fm-code-step-line">{m.settingsForgeCodeExpired()}</div>
        <div className="fm-code-step-actions">
          {onNewCode && (
            <Button variant="secondary" size="sm" autoFocus onClick={onNewCode}>
              {m.settingsForgeNewCode()}
            </Button>
          )}
          {close}
        </div>
      </div>
    );
  }
  if (ended) {
    return (
      <div className="fm-code-step" data-sign-in-ended="">
        <p role="alert" className="fm-code-step-error" data-settings-error="sign-in">
          {ended.error ??
            m.settingsDevicesSignInsFailed({
              who: place?.who ?? here,
              provider: providerName,
            })}
        </p>
        {(onRetry || close) && (
          <div className="fm-code-step-actions">
            {onRetry && (
              <Button variant="secondary" size="sm" onClick={onRetry}>
                {m.settingsForgeTryAgain()}
              </Button>
            )}
            {close}
          </div>
        )}
      </div>
    );
  }
  if (prompt && place && prompt.kind !== "select") {
    return (
      <PasteBack
        key={flow.key}
        flow={flow}
        providerName={providerName}
        place={place}
        onAnswer={onAnswer}
        onCancel={onCancel}
      />
    );
  }
  const site = page ?? catalogEntry(flow.providerId)?.codeSignIn?.site ?? hostOf(notice?.url);
  const code =
    notice?.kind === "device_code" && notice.userCode && site ? (
      <CodeStep
        key={`${flow.providerId}:${notice.userCode}`}
        providerId={flow.providerId}
        site={site}
        code={notice.userCode}
        {...(notice.url ? { url: notice.url } : {})}
        {...(notice.openFailed ? { openFailed: true } : {})}
        {...(place ? { finishes: place.who } : {})}
        onCancel={onCancel}
        {...(enterprise ? { enterprise } : {})}
      />
    ) : null;
  if (prompt) {
    // This computer's sign-in can send its page and a paste box together
    // (Claude, Codex, Antigravity): the provider's words and Open the
    // sign-in page stay above the box, the only way back to a closed tab.
    return (
      <>
        {!place &&
          (code ?? (notice && <NoticeLine notice={notice} waiting={false} onCancel={onCancel} />))}
        <PromptStep key={flow.key} prompt={prompt} onAnswer={onAnswer} onCancel={onCancel} />
      </>
    );
  }
  if (code) {
    return (
      <>
        {code}
        {children}
      </>
    );
  }
  if (place || !notice) {
    return (
      <>
        <div className="fm-sign-in-step-line">
          {m.settingsDevicesSignInsSigningIn({
            who: place?.who ?? here,
            provider: providerName,
          })}
        </div>
        <div className="fm-code-step-actions">
          {flow.link && <OpenLink link={flow.link} />}
          <Button variant="ghost" size="sm" onClick={onCancel}>
            {m.settingsDevicesCancel()}
          </Button>
        </div>
      </>
    );
  }
  // This computer's own sign-in waiting on the person's browser has no
  // other way out short of its code running out, which can take as long as
  // the provider allows.
  return (
    <NoticeLine
      notice={notice}
      waiting={notice.kind === "auth_url" || notice.kind === "device_code"}
      onCancel={onCancel}
    />
  );
}

/** What this computer's own sign-in says, with the address to copy and Open the sign-in page. */
function NoticeLine({
  notice,
  waiting,
  onCancel,
}: {
  notice: NonNullable<SignInView["notice"]>;
  /** Offers Cancel: nothing else ends a step waiting on the browser. */
  waiting: boolean;
  onCancel: () => void;
}) {
  const [openErrorUrl, setOpenErrorUrl] = useState<string | null>(null);
  const openFailed =
    Boolean(notice.openFailed) || (Boolean(notice.url) && openErrorUrl === notice.url);
  return (
    <div className="fm-sign-in-step-line" data-sign-in-notice={notice.kind}>
      {notice.message}
      {notice.providerId === CLAUDE_PROVIDER_ID && notice.kind !== "info" && (
        <div data-claude-own-subscription="" style={{ marginTop: 6 }}>
          {m.accountsConnectClaudeOwnSubscription()}
        </div>
      )}
      {openFailed && (
        <p
          role="alert"
          className="fm-code-step-error"
          data-sign-in-open-failed=""
          style={{ marginTop: 8 }}
        >
          {notice.deviceCodeOption
            ? m.accountsConnectNoBrowserCodex()
            : m.accountsConnectNoBrowser()}
        </p>
      )}
      {notice.url && (
        <div className="fm-sign-in-url" data-sign-in-url="">
          {notice.url}
        </div>
      )}
      {(notice.url || waiting) && (
        <div className="fm-code-step-actions" style={{ marginTop: 8 }}>
          {notice.url && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                const url = notice.url;
                if (!url) return;
                void window.infinitary.app.openExternal(url).then(
                  () => setOpenErrorUrl((prev) => (prev === url ? null : prev)),
                  () => setOpenErrorUrl(url),
                );
              }}
            >
              {m.accountsConnectOpenSignIn()}
            </Button>
          )}
          {notice.url && <CopyAddress key={notice.url} url={notice.url} />}
          {waiting && (
            <Button variant="ghost" size="sm" onClick={onCancel}>
              {m.accountsConnectCancel()}
            </Button>
          )}
        </div>
      )}
      {notice.userCode && <span className="fm-code-step-code">{notice.userCode}</span>}
    </div>
  );
}

function CopyAddress({ url }: { url: string }) {
  const { state, copy, status } = useCopyCode(url, true, {
    copied: m.accountsConnectAddressCopied(),
  });
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        pending={state === "copying"}
        pendingLabel={m.accountsCopyCodeCopying()}
        onClick={() => void copy()}
      >
        {m.accountsConnectCopyAddress()}
      </Button>
      {status}
    </>
  );
}

function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).host;
  } catch {
    return undefined;
  }
}

function OpenLink({ link }: { link: string }) {
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => void window.infinitary.app.openExternal(link).catch(() => {})}
    >
      {m.settingsDevicesSignInsOpenLink()}
    </Button>
  );
}

/** A prompt here: what to type or pick, with a draft that dies with the prompt. */
function PromptStep({
  prompt,
  onAnswer,
  onCancel,
}: {
  prompt: NonNullable<SignInView["prompt"]>;
  onAnswer: (value: string | null) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(prompt.kind === "text" ? (prompt.value ?? "") : "");
  return (
    <AuthPromptPanel
      prompt={prompt}
      promptValue={value}
      onPromptValue={setValue}
      onAnswer={(answer) => (answer === null ? onCancel() : onAnswer(answer))}
    />
  );
}

/**
 * What to paste back to a computer that runs work: the code, the address the
 * browser ends on, or a key. A browser sent back to this Mac lands where
 * another Mac's sign-in does not wait, so the page cannot be reached and its
 * address is what to paste; another user here gets it itself. What is typed
 * goes to that computer once and this window keeps it only while the box
 * shows it.
 */
function PasteBack({
  flow,
  providerName,
  place,
  onAnswer,
  onCancel,
}: {
  flow: SignInView;
  providerName: string;
  place: Pick<SignInPlace, "where" | "who"> & { onThisMac?: boolean };
  onAnswer: (value: string | null) => void;
  onCancel: () => void;
}) {
  const home = useFirstMatePlace();
  const { prompt, link } = flow;
  const [typed, setTyped] = useState(prompt?.kind === "text" ? (prompt.value ?? "") : "");
  const code = prompt?.kind === "manual_code" || (prompt?.kind !== "secret" && Boolean(link));
  const asked = !code ? "key" : returnsToLoopback(link) ? "address" : "code";
  return (
    <>
      <div className="fm-sign-in-step-line">
        {asked === "key"
          ? /^[aeiou]/i.test(providerName)
            ? m.settingsDevicesSignInsPasteKeyAn({ provider: providerName, who: place.who })
            : m.settingsDevicesSignInsPasteKeyA({ provider: providerName, who: place.who })
          : asked === "code"
            ? m.settingsDevicesSignInsPasteBackCode()
            : place.onThisMac
              ? m.settingsDevicesSignInsPasteBackHere({ who: place.who })
              : m.settingsDevicesSignInsPasteBackAddress()}
      </div>
      <form
        className="fm-code-step-actions"
        onSubmit={(event: React.FormEvent) => {
          event.preventDefault();
          if (typed) onAnswer(typed);
        }}
      >
        {code && link && <OpenLink link={link} />}
        <div style={{ flex: 1, minWidth: 200 }}>
          <Input
            mono
            type="password"
            value={typed}
            placeholder={
              asked === "key"
                ? m.settingsDevicesSignInsPasteYourKey()
                : asked === "address"
                  ? m.settingsDevicesSignInsPasteAddress()
                  : m.settingsDevicesSignInsPasteCode()
            }
            onChange={(event) => setTyped(event.target.value)}
            autoFocus
            aria-label={
              asked === "key"
                ? m.settingsDevicesSignInsKeyFor({ who: place.who })
                : asked === "address"
                  ? m.settingsDevicesSignInsAddressFor({ who: place.who })
                  : m.settingsDevicesSignInsCodeFor({ who: place.who })
            }
          />
        </div>
        <Button variant="primary" size="sm" type="submit" disabled={!typed}>
          {m.settingsDevicesSignInsSendTo({ who: place.who })}
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {m.settingsDevicesCancel()}
        </Button>
      </form>
      <div className="fm-sign-in-step-note">
        {m.settingsDevicesSignInsGoesOnce({ who: place.who, home: home.This })}
      </div>
    </>
  );
}

/** The host a new Copilot account signs in to, and the restart onto another. */
export type EnterpriseChoice = {
  /** The Enterprise host this attempt uses; absent is github.com. */
  host?: string;
  /** Start again on a GitHub Enterprise host, or on github.com with null. */
  onUse: (host: string | null) => void;
};

/**
 * A code step (INF-838): the code, Copy code, the full address it is entered
 * at with Copy address, one button that copies the code and opens that
 * page, Cancel, and a line that says the app is waiting - or, on a computer
 * that runs work, that it finishes the sign-in itself. A computer with no
 * working browser opener (WSL with no Windows hand-off, #1354) shows the
 * no-browser alert instead of nothing, and the address stays to copy.
 * Copilot adds that GitHub asks to approve a Copilot app, and a new
 * account's row to use GitHub Enterprise instead.
 */
function CodeStep({
  providerId,
  site,
  code,
  url,
  openFailed,
  finishes,
  onCancel,
  enterprise,
}: {
  providerId: string;
  site: string;
  code: string;
  url?: string;
  /** The sign-in's own opener already failed to open `url`; a later open that works clears it. */
  openFailed?: boolean;
  /** The computer that runs work that finishes the sign-in itself. */
  finishes?: string;
  onCancel: () => void;
  enterprise?: EnterpriseChoice;
}) {
  const { state, copy, status } = useCopyCode(code, true);
  const [openError, setOpenError] = useState(Boolean(openFailed));
  const [enterpriseOpen, setEnterpriseOpen] = useState(false);
  const fieldId = useId();
  const [host, setHost] = useState("");
  const [hostError, setHostError] = useState<string | null>(null);
  const copilot = Boolean(catalogEntry(providerId)?.codeSignIn?.enterprise);
  // An Enterprise sign-in names the address its code is entered at, even
  // when signing in again took it from the account and not the field.
  const page = enterprise?.host ?? (url && copilot ? githubEnterpriseHost(url) : null) ?? site;
  if (enterprise && enterpriseOpen) {
    return (
      <form
        className="fm-code-step"
        data-code-step={providerId}
        data-enterprise-step=""
        onSubmit={(event: React.FormEvent) => {
          event.preventDefault();
          const chosen = githubEnterpriseHost(host);
          if (!chosen) {
            setHostError(CODE_STEP_WORDS.badEnterprise);
            return;
          }
          enterprise.onUse(chosen);
        }}
      >
        <label htmlFor={fieldId} className="fm-code-step-line">
          {CODE_STEP_WORDS.enterpriseLabel}
        </label>
        <div className="fm-code-step-actions">
          <div style={{ flex: 1, minWidth: 220 }}>
            <Input
              id={fieldId}
              mono
              value={host}
              placeholder={CODE_STEP_WORDS.enterprisePlaceholder}
              aria-invalid={hostError ? "true" : undefined}
              aria-describedby={hostError ? `${fieldId}-error` : undefined}
              onChange={(event) => {
                setHost(event.target.value);
                setHostError(null);
              }}
              autoFocus
            />
          </div>
          <Button variant="primary" size="sm" type="submit">
            {CODE_STEP_WORDS.getCode}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setEnterpriseOpen(false)}>
            {CODE_STEP_WORDS.useGitHubCom}
          </Button>
        </div>
        {hostError && (
          <p id={`${fieldId}-error`} role="alert" className="fm-code-step-error">
            {hostError}
          </p>
        )}
      </form>
    );
  }
  return (
    <div className="fm-code-step" data-code-step={providerId}>
      <div className="fm-code-step-line" data-code-step-line="">
        {m.accountsCodeStepEnter({ site: page })}
        <span className="fm-code-step-code" data-code-step-code="">
          {code}
        </span>
        <CopyCodeButton state={state} onCopy={() => void copy()} />
        {status}
      </div>
      {url && openError && (
        <p role="alert" className="fm-code-step-error" data-sign-in-open-failed="">
          {m.accountsConnectNoBrowser()}
        </p>
      )}
      {url && (
        <div className="fm-sign-in-url" data-sign-in-url="" style={{ marginTop: 0 }}>
          {url}
        </div>
      )}
      <div className="fm-code-step-actions">
        {url && (
          <Button
            variant="primary"
            size="sm"
            autoFocus
            onClick={() => {
              void copy();
              void window.infinitary.app.openExternal(url).then(
                () => setOpenError(false),
                () => setOpenError(true),
              );
            }}
          >
            {m.accountsCodeStepCopyAndOpen({ site: page })}
          </Button>
        )}
        {url && <CopyAddress url={url} />}
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {m.accountsConnectCancel()}
        </Button>
        {enterprise && (
          <Button
            variant="ghost"
            size="sm"
            style={{ marginInlineStart: "auto" }}
            onClick={() => (enterprise.host ? enterprise.onUse(null) : setEnterpriseOpen(true))}
          >
            {enterprise.host ? CODE_STEP_WORDS.useGitHubCom : CODE_STEP_WORDS.useEnterprise}
          </Button>
        )}
      </div>
      <p className="fm-code-step-waiting" data-code-step-waiting="">
        {finishes
          ? m.settingsDevicesSignInsEnterCode({ who: finishes })
          : `${m.accountsCodeStepWaiting({ site: page })}${copilot ? ` ${CODE_STEP_WORDS.approve}` : ""}`}
      </p>
    </div>
  );
}
