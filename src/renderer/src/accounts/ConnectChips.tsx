import type { AccountView } from "@shared/accounts";
import {
  ANTIGRAVITY_PROVIDER_ID,
  ANTIGRAVITY_SIGN_IN_WORDS,
  antigravityMissingText,
} from "@shared/antigravity";
import * as m from "@shared/i18n/messages.generated";
import type { AuthPromptView, ProviderView, SignInWarning } from "@shared/providers";
import {
  API_KEY_LABEL,
  CLAUDE_PROVIDER_ID,
  catalogEntry,
  catalogServesRole,
  providerSignInNote,
} from "@shared/providers";
import type React from "react";
import { Fragment, useId, useState } from "react";
import { Button, Input } from "../design";
import { useRestLabel } from "../design/core/restLabel";
import { useFirstMatePlace } from "../devices/useFirstMatePlace";
import { CustomApiDialog, CustomApiForm } from "./CustomApiForm";
import "./connectChips.css";

/**
 * The provider chip row and the sign-in aside, shared by the first-launch
 * gate on the stage and the Intelligence tab's "Add account" foot (design
 * skill `components/core/ConnectChips`). One row: the providers whose
 * accounts can serve Firstmate itself, and - a hairline apart, under the
 * micro label "crew only" - any whose accounts can only run crew. The
 * grouping is derived from the catalog's roles and is the guidance; every
 * provider in today's catalog serves Firstmate, so the row is one group.
 * Every chip stays a live button. Sign-in is the provider's
 * own flow (a browser bounce, a device code, a pasted key), rendered by the
 * same aside wherever the row sits; nothing here names the machinery.
 */

const plusIcon = (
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

/**
 * A connected account on the stage, in its chip's place: why it cannot
 * answer yet (or that it is connected) shows on rest, the pointer's or the
 * keyboard's focus, so it is a Tab stop of its own, and its accessible
 * description carries the same sentence (docs/keyboard.md, "Facts shown on
 * rest").
 */
function ConnectedAccount({
  providerId,
  why,
  unavailable,
  children,
}: {
  providerId: string;
  why: string;
  unavailable: boolean;
  children: React.ReactNode;
}) {
  const rest = useRestLabel(why, { fact: true });
  return (
    <span
      className="fm-connect-account"
      data-connect-account={providerId}
      data-unavailable={unavailable ? "true" : undefined}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a fact shown on rest is a stop of its own, so the keyboard reads it as the pointer does
      tabIndex={0}
      aria-description={why}
      {...rest}
    >
      {children}
    </span>
  );
}

/**
 * A provider's chip. One that cannot be pressed for a reason (nothing on
 * this computer runs it, or Claude already uses this computer's login)
 * stays a Tab stop, marked off rather than disabled, so the keyboard reaches
 * the reason: it shows on rest, the pointer's or the keyboard's focus, and
 * rides the chip's accessible description (docs/keyboard.md, "Facts shown
 * on rest"). A press there does nothing.
 */
function ProviderChip({
  providerId,
  name,
  reason,
  busy,
  onConnect,
  children,
}: {
  providerId: string;
  name: string;
  /** Why the chip cannot be pressed; absent while it can. */
  reason: string | undefined;
  busy: boolean;
  onConnect: () => void;
  children: React.ReactNode;
}) {
  const rest = useRestLabel(reason, { fact: true });
  return (
    <button
      type="button"
      className="fm-connect-chip"
      data-connect-provider={providerId}
      aria-label={name}
      title={reason === undefined ? name : undefined}
      aria-description={reason !== undefined && reason !== name ? reason : undefined}
      aria-disabled={reason !== undefined ? "true" : undefined}
      disabled={busy}
      {...rest}
      onClick={() => {
        if (reason === undefined) onConnect();
      }}
    >
      {children}
    </button>
  );
}

/**
 * The providers whose program keeps one login for the whole computer on older
 * work computers built before each account kept a folder of its own
 * (`docs/claude-client.md`, `docs/antigravity-client.md`).
 */
const ONE_LOGIN_PROVIDERS = new Set([CLAUDE_PROVIDER_ID, ANTIGRAVITY_PROVIDER_ID]);

export type ProviderGroups = { firstmate: ProviderView[]; crew: ProviderView[] };

export function groupProviders(providers: readonly ProviderView[]): ProviderGroups {
  const groups: ProviderGroups = { firstmate: [], crew: [] };
  for (const provider of providers) {
    const serves = catalogServesRole(provider.id, "firstmate");
    (serves ? groups.firstmate : groups.crew).push(provider);
  }
  return groups;
}

export type ProviderChipsProps = {
  providers: readonly ProviderView[];
  /** The accounts already connected; a provider with one reads differently. */
  accounts: readonly AccountView[];
  /** The provider whose sign-in is in flight, if any. */
  busyProviderId: string | null;
  /** Stops provider sign-in starts only; custom connection management stays available. */
  signInOff?: string;
  onConnect: (provider: ProviderView) => void;
  /**
   * `foot`: the Intelligence tab's row, where accounts are listed above and
   * a connected provider's chip offers another account. `stage`: the
   * first-launch gate, where a connected account - one that cannot answer
   * yet, or the gate would be down - shows in place of its chip, since
   * nothing else on the stage lists it.
   */
  variant: "foot" | "stage";
  /**
   * Where the accounts sign in: this Mac, or a computer that runs work,
   * which says Claude's words about that computer (docs/helper.md, "Its own
   * sign-ins"). A computer's Custom API chip is `custom`, drawn by its group.
   */
  place?: "here" | "there";
  placeName?: string;
  /**
   * A computer's Custom API chip. `onOpen` absent keeps it disabled, with
   * `note` (an older Firstmate there).
   */
  custom?: { onOpen?: () => void; note?: string };
};

export function ProviderChips({
  providers,
  accounts,
  busyProviderId,
  signInOff,
  onConnect,
  variant,
  place = "here",
  placeName,
  custom,
}: ProviderChipsProps) {
  const [customOpen, setCustomOpen] = useState(false);
  const home = useFirstMatePlace();
  const groups = groupProviders(providers);
  const connected = new Map<string, AccountView>();
  for (const account of accounts) {
    if (!connected.has(account.providerId)) connected.set(account.providerId, account);
  }
  const chip = (provider: ProviderView) => {
    const busy = busyProviderId === provider.id;
    const account = connected.get(provider.id);
    // No way in, and the backend said why (a client the person installs,
    // F14): a chip stays, disabled, with its words.
    const unavailable = provider.authTypes.length === 0 ? provider.unavailable : undefined;
    if (variant === "stage" && account) {
      // An account on the stage while the gate is up says why it cannot
      // answer yet, when it knows: nothing to run it on this Mac, or a
      // login not signed in.
      const note =
        unavailable?.note ?? (account.connected ? undefined : m.accountsConnectNotSignedIn());
      const why =
        account.detail ??
        unavailable?.detail ??
        (account.connected
          ? undefined
          : m.accountsConnectNotSignedInYet({ provider: provider.name, here: home.this }));
      return (
        <ConnectedAccount
          key={provider.id}
          providerId={provider.id}
          why={why ?? m.accountsConnectConnected({ provider: provider.name })}
          unavailable={Boolean(note)}
        >
          <span className="fm-connect-account-dot" aria-hidden="true" />
          <b>{provider.name}</b>
          <span>{account.label}</span>
          {note && <span className="fm-connect-chip-note">{note}</span>}
        </ConnectedAccount>
      );
    }
    // Each Claude and Antigravity account here, and on a newer work computer,
    // keeps its login in a folder of its own (`docs/claude-client.md`,
    // `docs/antigravity-client.md`); a newer work computer names which login
    // each row uses (`claudeLogin` / `antigravityLogin`), and an older one
    // never does, so its rows tell them apart.
    // A provider kept to one account on its program's own sign-in
    // (`ProviderView.oneAccount`, Antigravity on agy's sign-in) adds no
    // second, here or there.
    const oneTaken = provider.oneAccount === true && account !== undefined;
    const loginTaken =
      oneTaken ||
      (ONE_LOGIN_PROVIDERS.has(provider.id) &&
        account !== undefined &&
        place === "there" &&
        (provider.id === CLAUDE_PROVIDER_ID
          ? !accounts.some(
              (row) => row.providerId === CLAUDE_PROVIDER_ID && row.claudeLogin !== undefined,
            )
          : !accounts.some(
              (row) =>
                row.providerId === ANTIGRAVITY_PROVIDER_ID && row.antigravityLogin !== undefined,
            )));
    // There, Claude's chip says in place why it is off; its rest label names
    // the account the sign-in holds and how to change it, since signing in to
    // another account in a terminal there is the one way to another Claude
    // account and the row follows it (docs/quota.md, "A changed login").
    // Neither names the client behind Claude (tests/e2e/phase5-quota.spec.ts).
    const claudeTaken = loginTaken && provider.id === CLAUDE_PROVIDER_ID;
    const note =
      unavailable && provider.id === CLAUDE_PROVIDER_ID && place === "there"
        ? CONNECT_CHIP_NOTES.installClaudeThere
        : (unavailable?.note ?? (claudeTaken ? m.accountsConnectClaudeSignInNote() : undefined));
    const name = oneTaken
      ? m.accountsConnectAntigravityAgySignIn({
          here: place === "there" && placeName ? placeName : home.this,
        })
      : loginTaken
        ? provider.id === ANTIGRAVITY_PROVIDER_ID
          ? m.accountsConnectAntigravityLoginThere()
          : m.accountsConnectClaudeLoginThere()
        : account
          ? m.accountsConnectAddAnother({ provider: provider.name })
          : m.accountsConnectProvider({ provider: provider.name });
    // Why the chip cannot be pressed: what the backend said (F14), or the
    // login Claude already uses; a provider with no way in and no word why
    // says that it cannot be added.
    const claudeRest =
      claudeTaken && account && !account.access
        ? m.accountsConnectClaudeSignInRestThere({ account: account.label })
        : undefined;
    // A provider off for now keeps the computer's own words: there is
    // nothing to install.
    const reason =
      provider.authTypes.length === 0
        ? unavailable &&
          !unavailable.comingSoon &&
          provider.id === ANTIGRAVITY_PROVIDER_ID &&
          placeName
          ? antigravityMissingText(placeName, unavailable.appFound === true)
          : (unavailable?.detail ?? name)
        : loginTaken
          ? (claudeRest ?? name)
          : undefined;
    const chipElement = (
      <ProviderChip
        key={provider.id}
        providerId={provider.id}
        name={name}
        reason={signInOff ?? reason}
        busy={busy}
        onConnect={() => onConnect(provider)}
      >
        {plusIcon}
        <span>{busy ? m.accountsConnectConnecting() : provider.name}</span>
        {note && <span className="fm-connect-chip-note">{note}</span>}
        {providerSignInNote(provider) && (
          <span className="fm-connect-chip-note">{providerSignInNote(provider)}</span>
        )}
      </ProviderChip>
    );
    const install = unavailable?.link;
    if (!install) return chipElement;
    // Where to install what is missing sits beside the chip, never inside
    // it: the chip is a button, and a link inside a button is never reached.
    return (
      <Fragment key={provider.id}>
        {chipElement}
        <a
          href={install.url}
          className="fm-connect-chip-link"
          data-connect-install={provider.id}
          onClick={(event) => {
            event.preventDefault();
            void window.infinitary.app.openExternal(install.url).catch(() => {});
          }}
        >
          {install.label}
        </a>
      </Fragment>
    );
  };
  return (
    <div className="fm-connect-chips" data-connect-chips={variant}>
      {groups.firstmate.map(chip)}
      {place === "here" && (
        <button
          type="button"
          className="fm-connect-chip"
          data-connect-custom-api
          onClick={() => setCustomOpen(true)}
        >
          {plusIcon}
          <span>{m.accountsConnectCustomApi()}</span>
        </button>
      )}
      {place === "there" && custom && (
        <button
          type="button"
          className="fm-connect-chip"
          data-connect-custom-api
          disabled={!custom.onOpen}
          title={custom.note}
          onClick={() => custom.onOpen?.()}
        >
          {plusIcon}
          <span>{m.accountsConnectCustomApi()}</span>
          {custom.note && <span className="fm-connect-chip-note">{custom.note}</span>}
        </button>
      )}
      {customOpen && (
        <CustomApiDialog label={m.accountsCustomApiAddTitle()} onClose={() => setCustomOpen(false)}>
          <CustomApiForm firstSetup={variant === "stage"} onClose={() => setCustomOpen(false)} />
        </CustomApiDialog>
      )}
      {groups.crew.length > 0 && (
        // The label and its chips wrap as one unit, so "crew only" never
        // ends a line with its group on the next.
        <span className="fm-connect-group" data-connect-group="crew">
          {groups.firstmate.length > 0 && <span className="fm-connect-sep" aria-hidden="true" />}
          <span className="fm-connect-label">{m.accountsConnectCrewOnly()}</span>
          {groups.crew.map(chip)}
        </span>
      )}
    </div>
  );
}

/** The notes a chip on a computer that runs work carries. */
export const CONNECT_CHIP_NOTES = {
  /** A Claude chip on a computer that runs work, where Claude Code is not installed. */
  get installClaudeThere() {
    return m.accountsConnectInstallClaudeThere();
  },
  /** A Custom API chip on a computer that runs an older Firstmate. */
  get updateThere() {
    return m.accountsConnectUpdateThere();
  },
} as const;

/**
 * The sign-in a provider offers; two means the person picks first. A
 * provider that signs in with a code (Copilot, Kimi Code) starts it at once
 * (INF-838), and one Pi offers only a key for (OpenCode Go) asks for it.
 */
export function connectMethods(
  provider: Pick<ProviderView, "id" | "authTypes">,
): ("oauth" | "api_key")[] {
  const methods = provider.authTypes.filter((type) => type === "oauth" || type === "api_key");
  return catalogEntry(provider.id)?.codeSignIn && methods.includes("oauth") ? ["oauth"] : methods;
}

/**
 * Whether pressing a provider's chip opens a step before its sign-in: a
 * choice between two ways in, or the words a provider's terms need said
 * first (Antigravity, INF-3776). Otherwise its one way in starts at once.
 */
export function asksFirst(provider: Pick<ProviderView, "id" | "authTypes">): boolean {
  return (
    connectMethods(provider).length > 1 || catalogEntry(provider.id)?.signInWarning !== undefined
  );
}

/**
 * A provider that signs in either way asks which, before anything opens:
 * the browser bounce, or a pasted key. Rendered like Pi's own select, in
 * the same aside, so the two flows read as one. A provider with one way in
 * never shows this.
 */
export function AuthMethodChoice({
  provider,
  onPick,
  onCancel,
  framed = false,
  placeName,
}: {
  provider: ProviderView;
  onPick: (type: "oauth" | "api_key") => void;
  onCancel: () => void;
  framed?: boolean;
  placeName?: string;
}) {
  const catalogWarning = catalogEntry(provider.id)?.signInWarning;
  const warning =
    catalogWarning && provider.id === ANTIGRAVITY_PROVIDER_ID && placeName
      ? { ...catalogWarning, sentences: ANTIGRAVITY_SIGN_IN_WORDS.sentencesAt(placeName) }
      : catalogWarning;
  const methods = connectMethods(provider);
  const body = warning ? (
    <SignInWarningStep
      providerId={provider.id}
      warning={warning}
      onGo={() => onPick(methods[0] ?? "oauth")}
      onCancel={onCancel}
    />
  ) : (
    <div
      className="fm-connect-aside"
      data-connect-method={provider.id}
      style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 4 }}
    >
      <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-1)" }}>
        {m.accountsConnectHow({ provider: provider.name })}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Button variant="secondary" size="sm" onClick={() => onPick("oauth")}>
          {m.accountsConnectBrowser()}
        </Button>
        <Button variant="secondary" size="sm" onClick={() => onPick("api_key")}>
          {API_KEY_LABEL}
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {m.accountsConnectCancel()}
        </Button>
      </div>
    </div>
  );
  return framed ? (
    <div className="fm-connect-aside-frame" data-connect-aside="">
      {body}
    </div>
  ) : (
    body
  );
}

/**
 * What a provider's terms need said before its sign-in starts (design skill
 * `components/core/ConnectChips`): the title, the sentences, the links that
 * open in the browser, then the button that starts the sign-in beside Not
 * now. Nothing runs until the person presses the first.
 */
function SignInWarningStep({
  providerId,
  warning,
  onGo,
  onCancel,
}: {
  providerId: string;
  warning: SignInWarning;
  onGo: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  return (
    <section
      className="fm-connect-aside fm-sign-in-warning"
      data-connect-method={providerId}
      data-sign-in-warning={providerId}
      aria-labelledby={titleId}
    >
      <div id={titleId} className="fm-sign-in-warning-title">
        {warning.title}
      </div>
      {warning.sentences.map((sentence) => (
        <p key={sentence} className="fm-sign-in-warning-line">
          {sentence}
        </p>
      ))}
      <div className="fm-sign-in-warning-links">
        {warning.links.map((link) => (
          <a
            key={link.url}
            href={link.url}
            className="fm-sign-in-warning-link"
            onClick={(event) => {
              event.preventDefault();
              void window.infinitary.app.openExternal(link.url).catch(() => {});
            }}
          >
            {link.label}
          </a>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Button variant="primary" size="sm" onClick={onGo}>
          {warning.go}
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {warning.notNow}
        </Button>
      </div>
    </section>
  );
}

export function AuthPromptPanel({
  prompt,
  promptValue,
  onPromptValue,
  onAnswer,
}: {
  prompt: AuthPromptView;
  promptValue: string;
  onPromptValue: (value: string) => void;
  onAnswer: (value: string | null) => void;
}) {
  const entry = catalogEntry(prompt.providerId);
  const keyWhere = prompt.kind === "secret" ? entry?.keySignIn : undefined;
  return (
    <div
      className="fm-connect-aside"
      style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 4 }}
    >
      <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-1)" }}>{prompt.message}</div>
      {keyWhere && entry && (
        <div data-connect-key-where="" style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
          {m.accountsConnectKeyWhere({ site: keyWhere.site, provider: entry.name })}
        </div>
      )}
      {prompt.kind === "select" && prompt.options ? (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {prompt.options.map((option) => (
            <Button
              key={option.id}
              variant="secondary"
              size="sm"
              onClick={() => onAnswer(option.id)}
            >
              {option.label}
            </Button>
          ))}
          <Button variant="ghost" size="sm" onClick={() => onAnswer(null)}>
            {m.accountsConnectCancel()}
          </Button>
        </div>
      ) : (
        <form
          style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
          onSubmit={(event: React.FormEvent) => {
            event.preventDefault();
            onAnswer(promptValue);
          }}
        >
          <div style={{ flex: 1, minWidth: 220 }}>
            <Input
              mono
              type={prompt.kind === "secret" ? "password" : "text"}
              value={promptValue}
              placeholder={prompt.placeholder ?? ""}
              onChange={(event) => onPromptValue(event.target.value)}
              autoFocus
            />
          </div>
          <Button variant="primary" size="sm" type="submit">
            {m.accountsConnectSubmit()}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onAnswer(null)}>
            {m.accountsConnectCancel()}
          </Button>
        </form>
      )}
    </div>
  );
}
