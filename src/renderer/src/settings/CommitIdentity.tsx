import { commitIdentitySchema, type ForgeSignInView } from "@shared/forges";
import * as m from "@shared/i18n/messages.generated";
import { useId, useState } from "react";
import { Button, Input } from "../design";

export function CommitIdentity({
  connection,
  deviceId,
}: {
  connection: Pick<ForgeSignInView, "host" | "commitIdentity" | "identityRevision">;
  deviceId?: string;
}) {
  const id = useId();
  const saved = connection.commitIdentity;
  const pair = saved && saved !== "unreadable" ? saved : null;
  const [name, setName] = useState(pair?.name ?? "");
  const [email, setEmail] = useState(pair?.email ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const revision = connection.identityRevision;
  if (saved === undefined || !revision) return null;
  const parsed = commitIdentitySchema.safeParse({ name, email });
  const save = async (value: typeof pair) => {
    setBusy(true);
    setError(false);
    try {
      await window.infinitary.forges.setCommitIdentity(connection.host, value, revision, deviceId);
      setName(value?.name ?? "");
      setEmail(value?.email ?? "");
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="fm-connect-aside fm-forges-aside" data-commit-identity={connection.host}>
      <summary data-commit-identity-summary="">
        {m.settingsForgeCommitIdentitySummary({
          identity:
            saved === "unreadable"
              ? m.settingsForgeCommitUnreadable()
              : pair
                ? `${pair.name} <${pair.email}>`
                : m.settingsForgeCommitDefault(),
        })}
      </summary>
      <form
        className="fm-forges-identity-fields"
        onSubmit={(event) => {
          event.preventDefault();
          if (parsed.success && !busy) void save(parsed.data);
        }}
      >
        <label htmlFor={`${id}-name`}>
          {m.settingsAddProjectName()}
          <Input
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
        <div className="fm-forges-aside-actions">
          <Button type="submit" size="sm" disabled={busy || !parsed.success}>
            {m.settingsAutomationSave()}
          </Button>
          {saved !== null && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void save(null)}
            >
              {m.settingsForgeCommitDefault()}
            </Button>
          )}
        </div>
        {error && <p role="alert">{m.settingsForgeCommitSaveFailed()}</p>}
      </form>
    </details>
  );
}
