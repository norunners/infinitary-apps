import { SECRET_ASK_CARD_WORDS, SECRETS_KEYRING_WORDS } from "@shared/secrets";
import { type FormEvent, useId, useRef, useState } from "react";
import { Button, SecretField, type SecretFieldHandle } from "../design";

/**
 * Unlock and Set up keyring in a window on another computer, for a first
 * mate's computer whose secret store is GNOME Keyring (docs/secrets.md, "From
 * a window on another computer"): the keyring password is typed here in
 * SecretField, twice for a new keyring, and sent once inside the Unlock
 * request. The fields empty as it is sent.
 */
export function KeyringPasswordForm({
  there,
  create,
  busy,
  onSend,
}: {
  /** The first mate's computer, which keeps the keyring. */
  there: string;
  /** No keyring yet: the password makes one, so it is asked twice. */
  create: boolean;
  busy: boolean;
  onSend: (password: { value: string; create: boolean }) => Promise<void>;
}) {
  const prefix = useId();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const field = useRef<SecretFieldHandle>(null);
  const differ = create && again !== "" && password !== again;
  const label = create
    ? SECRET_ASK_CARD_WORDS.setup("no-keyring", false).button
    : SECRET_ASK_CARD_WORDS.unlock;
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || differ) return;
    if (password === "" || (create && again === "")) {
      field.current?.focus();
      return;
    }
    const value = password;
    setPassword("");
    setAgain("");
    await onSend({ value, create });
  };
  return (
    <form
      className="fm-secrets-keyring"
      onSubmit={(event) => void send(event)}
      autoComplete="off"
      aria-label={label}
      data-secrets-keyring={create ? "create" : "unlock"}
    >
      <p>{SECRETS_KEYRING_WORDS.how(there, create)}</p>
      <label htmlFor={`${prefix}-password`}>
        {SECRETS_KEYRING_WORDS.password}
        <SecretField
          id={`${prefix}-password`}
          handle={field}
          value={password}
          disabled={busy}
          onValue={setPassword}
        />
      </label>
      {create && (
        <label htmlFor={`${prefix}-again`}>
          {SECRETS_KEYRING_WORDS.passwordAgain}
          <SecretField id={`${prefix}-again`} value={again} disabled={busy} onValue={setAgain} />
        </label>
      )}
      {differ && (
        <p className="fm-secrets-muted" data-secrets-keyring-differ="">
          {SECRETS_KEYRING_WORDS.differ}
        </p>
      )}
      <div className="fm-secrets-actions">
        <Button
          type="submit"
          variant="secondary"
          pending={busy}
          off={differ}
          note={differ ? SECRETS_KEYRING_WORDS.differ : undefined}
        >
          {label}
        </Button>
      </div>
    </form>
  );
}
