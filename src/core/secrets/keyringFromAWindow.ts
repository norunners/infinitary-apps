import { SECRETS_KEYRING_WORDS, type SecretsView } from "@shared/secrets";
import type { CustodySetup, KeyringPassword } from "./custody";

/**
 * Unlock and Set up keyring where the store's prompt cannot help: from a
 * window on another computer, and on a first mate's computer with no screen
 * (docs/secrets.md, "From a window on another computer" and "Opening GNOME
 * Keyring with its password"). `SecretsSettings` asks these; they hold no state.
 */

/**
 * Whether Unlock or Set up keyring would take a typed keyring password: only
 * while one of them is offered, and only where the store is GNOME Keyring,
 * read from the bus.
 */
export async function keyringPasswordHere(
  keyring: KeyringPassword | undefined,
  availability: SecretsView["availability"],
  setup: SecretsView["setup"],
): Promise<boolean> {
  const needed =
    setup === "no-keyring" ||
    (setup === undefined && (availability === "locked" || availability === "unavailable"));
  return needed && (await keyring?.offered()) === true;
}

/**
 * What Unlock without a password answers instead of running the store's
 * prompt, or undefined where the prompt may run: a window on another computer
 * never runs it, and neither does a computer with no screen to show it on.
 */
export async function unlockWithoutPrompt(
  host: { screen?: () => Promise<boolean>; keyringPassword?: KeyringPassword },
  asked: { remote: string | undefined; lacking: CustodySetup | undefined; there: string },
  onlyThere: () => string,
): Promise<string | undefined> {
  if (asked.remote)
    return asked.lacking === "no-store"
      ? onlyThere()
      : SECRETS_KEYRING_WORDS.screenThere(asked.there);
  if (asked.lacking !== "no-store" && host.screen && !(await host.screen()))
    return SECRETS_KEYRING_WORDS.noScreen((await host.keyringPassword?.offered()) === true);
  return undefined;
}

/**
 * Unlock or Set up keyring with the keyring password a window typed: GNOME
 * Keyring's own password methods, never a prompt, and the store's lock state
 * after is the answer, said as the message (null once open). The password
 * lives only in this request and is zeroed after.
 */
export async function openWithKeyringPassword(
  keyring: KeyringPassword | undefined,
  password: { value: string; create: boolean },
  there: string,
): Promise<string | null> {
  const bytes = Buffer.from(password.value, "utf8");
  try {
    if (!keyring || !(await keyring.offered())) return SECRETS_KEYRING_WORDS.screenThere(there);
    const answer = await keyring.open(bytes, password.create);
    if (answer === "unlocked") return null;
    if (answer === "still-locked") return SECRETS_KEYRING_WORDS.wrong(there);
    if (answer === "changed") return SECRETS_KEYRING_WORDS.changed(there);
    return SECRETS_KEYRING_WORDS.unanswered(there);
  } finally {
    bytes.fill(0);
  }
}
