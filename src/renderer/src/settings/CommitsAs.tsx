import { type CommitIdentity, commitIdentitySchema, type ForgeSignInView } from "@shared/forges";
import * as m from "@shared/i18n/messages.generated";
import { useEffect, useId, useRef, useState } from "react";
import { Button, Input } from "../design";
import { focusWithRing } from "../design/focus";

type Connection = Pick<ForgeSignInView, "host" | "commitIdentity" | "identityRevision">;

/**
 * A sign-in's Commits as row (docs/forge.md, "Commit identity on a
 * connection"; design skill `components/devices/SignInOnAMac`, "Commits
 * as"): under each signed-in host row in its computer's group, on the same
 * grid with no dot and no hairline, the name and email new commits through
 * that sign-in carry, and a small Change that opens the form as an aside.
 * The form takes the focus on Name, and Save, Use Git's settings, Cancel
 * or Escape gives it back to Change. `where` names the computer ("on Mac
 * mini"), since each computer keeps its own.
 */
export function CommitsAs({
  connection,
  deviceId,
  hostName,
  where,
}: {
  connection: Connection;
  /** The computer that keeps it; absent for the first mate's computer. */
  deviceId?: string;
  hostName: string;
  where: string;
}) {
  const [open, setOpen] = useState(false);
  const change = useRef<HTMLButtonElement>(null);
  const saved = connection.commitIdentity;
  const revision = connection.identityRevision;
  if (saved === undefined || !revision) return null;
  const pair = saved && saved !== "unreadable" ? saved : null;
  const close = () => {
    setOpen(false);
    // The form is gone once this commits; Change is the press that opened it.
    requestAnimationFrame(() => {
      if (change.current) focusWithRing(change.current);
    });
  };
  return (
    <div data-commit-identity={connection.host}>
      <div className="fm-forges-row fm-forges-identity" data-commit-identity-row="">
        <span aria-hidden="true" />
        <span className="fm-forges-identity-label">{m.settingsForgeCommitsAs()}</span>
        <span className="fm-forges-who">
          <span
            className="fm-forges-state"
            data-commit-identity-value=""
            data-tone={saved === "unreadable" ? "danger" : undefined}
          >
            {saved === "unreadable"
              ? m.settingsForgeCommitUnreadable()
              : pair
                ? `${pair.name} <${pair.email}>`
                : m.settingsForgeCommitGit({ where })}
          </span>
        </span>
        <span className="fm-forges-action">
          <Button
            ref={change}
            variant="ghost"
            size="sm"
            aria-expanded={open}
            aria-label={m.settingsForgeCommitChangeLabel({ host: hostName, where })}
            data-commit-identity-change=""
            onClick={() => setOpen((now) => !now)}
          >
            {m.settingsForgeCommitChange()}
          </Button>
        </span>
        <span className="fm-forges-menu" />
      </div>
      {open && (
        <CommitIdentityForm
          host={connection.host}
          pair={pair}
          clearable={saved !== null}
          revision={revision}
          deviceId={deviceId}
          where={where}
          onClose={close}
        />
      )}
    </div>
  );
}

function CommitIdentityForm({
  host,
  pair,
  clearable,
  revision,
  deviceId,
  where,
  onClose,
}: {
  host: string;
  pair: CommitIdentity | null;
  /** A name is saved, readable or not: Use Git's settings clears it. */
  clearable: boolean;
  revision: string;
  deviceId: string | undefined;
  where: string;
  onClose: () => void;
}) {
  const id = useId();
  const nameField = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(pair?.name ?? "");
  const [email, setEmail] = useState(pair?.email ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    nameField.current?.focus();
  }, []);
  const parsed = commitIdentitySchema.safeParse({ name, email });
  const save = async (value: CommitIdentity | null) => {
    setBusy(true);
    setError(false);
    try {
      await window.infinitary.forges.setCommitIdentity(host, value, revision, deviceId);
      onClose();
    } catch {
      setError(true);
      setBusy(false);
    }
  };
  return (
    <form
      className="fm-connect-aside fm-forges-aside fm-forges-identity-fields"
      data-commit-identity-form=""
      aria-label={m.settingsForgeCommitsAs()}
      onSubmit={(event) => {
        event.preventDefault();
        if (parsed.success && !busy) void save(parsed.data);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing || busy) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <label htmlFor={`${id}-name`}>
        {m.settingsAddProjectName()}
        <Input
          ref={nameField}
          id={`${id}-name`}
          value={name}
          required
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label htmlFor={`${id}-email`}>
        {m.settingsForgeCommitEmail()}
        <Input
          mono
          id={`${id}-email`}
          type="email"
          value={email}
          required
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>
      <p className="fm-forges-identity-hint">{m.settingsForgeCommitHint({ where })}</p>
      <div className="fm-forges-aside-actions">
        <Button type="submit" variant="primary" size="sm" disabled={busy || !parsed.success}>
          {m.settingsAutomationSave()}
        </Button>
        {clearable && (
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => void save(null)}>
            {m.settingsForgeCommitDefault()}
          </Button>
        )}
        <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>
          {m.settingsForgeCancel()}
        </Button>
      </div>
      {error && (
        <p role="alert" className="fm-forges-identity-error">
          {m.settingsForgeCommitSaveFailed()}
        </p>
      )}
    </form>
  );
}
