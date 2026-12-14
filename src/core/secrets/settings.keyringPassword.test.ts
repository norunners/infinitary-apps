import { SECRETS_KEYRING_WORDS, type SecretEntryInput, type SecretsView } from "@shared/secrets";
import { describe, expect, it, vi } from "vitest";
import { disposableCustody, standInKeyring } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { asAView } from "../askedFromAView";
import { ProtectedSecrets } from "./protected";
import { SecretsSettings } from "./settings";

const INPUT = {
  label: "Staging deploy token",
  value: "invented-staging-value",
  expectedVersion: 0,
  expectedRevision: null,
  environment: "staging",
} satisfies SecretEntryInput;
/** The first mate's computer as its paired windows name it. */
const HOME_NAME = "Lab server";
const PASSWORD = "invented-keyring-password";
const AIR = "paired-macbook-air";
const fromAir = <T>(work: () => T): T => asAView(work, { view: AIR });

/**
 * The real controller over disposable custody, with a stand-in GNOME Keyring
 * whose password opens it, and a stand-in for the store's prompt that only
 * counts how often Unlock asked for it.
 */
function fixture(options: { screen?: boolean } = {}) {
  const custody = disposableCustody();
  const dir = scratchDir("secrets-keyring-password-");
  const keyring = standInKeyring(custody, PASSWORD);
  const prompt = vi.fn(async () => {
    custody.state = "open";
    return true;
  });
  const settings = new SecretsSettings({
    open: (initialize) =>
      ProtectedSecrets.open({
        dir,
        custody,
        initialize,
        environment: () => ({}),
        authentication: { available: async () => true, confirm: async () => true },
      }),
    unlock: prompt,
    keyringPassword: keyring,
    ...(options.screen === undefined ? {} : { screen: async () => options.screen === true }),
    raise: () => {},
    withdraw: () => {},
    changed: () => {},
    homeName: () => HOME_NAME,
  });
  return { custody, keyring, prompt, settings };
}

const unlockWith = (value: string, create = false) =>
  ({ kind: "unlock", password: { value, create } }) as const;

// Intent: the approved plan for a first mate's computer with no screen (part 4,
// keyring-from-window): a home whose store is GNOME Keyring unlocks, or makes
// its login keyring, from Settings -> Secrets in a window on another computer,
// the password sent once inside the request; a wrong password says so; any
// other store keeps Unlock on that computer's screen; and a home with no
// screen says so on its own Unlock instead of opening a prompt nobody sees
// (docs/secrets.md, "From a window on another computer").
describe("Unlock with the keyring password from a window on another computer", () => {
  it("unlocks a GNOME Keyring home from a window, saying so when the password is wrong", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    f.custody.state = "locked";
    const locked = await fromAir(() => f.settings.view());
    expect(locked.availability).toBe("locked");
    expect(locked.keyringPassword).toBe(true);

    const wrong = await fromAir(() => f.settings.action(unlockWith("not-the-password")));
    expect(wrong.message).toBe(SECRETS_KEYRING_WORDS.wrong(HOME_NAME));
    expect(wrong.availability).toBe("locked");

    const right = await fromAir(() => f.settings.action(unlockWith(PASSWORD)));
    expect(right.message).toBeNull();
    expect(right.availability).toBe("available");
    expect(right.entries.map((entry) => entry.label)).toEqual([INPUT.label]);
    expect(right.keyringPassword).toBeUndefined();
    // GNOME Keyring's own password methods opened it: the store's prompt never ran.
    expect(f.prompt).not.toHaveBeenCalled();
    // Each password lived only in its request.
    expect(f.keyring.sent).toHaveLength(2);
    for (const sent of f.keyring.sent) expect(sent.every((byte) => byte === 0)).toBe(true);
  });

  it("sets up the login keyring from a window where the store has none", async () => {
    const f = fixture();
    f.custody.lacks = "no-keyring";
    const before = await fromAir(() => f.settings.view());
    expect(before.setup).toBe("no-keyring");
    expect(before.keyringPassword).toBe(true);
    const after = await fromAir(() => f.settings.action(unlockWith("chosen-password", true)));
    expect(after.message).toBeNull();
    expect(after.setup).toBeUndefined();
    expect(f.keyring.password).toBe("chosen-password");
    expect(f.prompt).not.toHaveBeenCalled();
  });

  it("says the keyring changed when it no longer needs what the window typed for", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    f.custody.state = "locked";
    const view = await fromAir(() => f.settings.action(unlockWith(PASSWORD, true)));
    expect(view.message).toBe(SECRETS_KEYRING_WORDS.changed(HOME_NAME));
    expect(view.availability).toBe("locked");
  });

  it("keeps Unlock on that computer's screen for any other store, opening nothing from a window", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    f.custody.state = "locked";
    f.keyring.gnome = false;
    const view: SecretsView = await fromAir(() => f.settings.view());
    expect(view.keyringPassword).toBeUndefined();
    const screenThere = SECRETS_KEYRING_WORDS.screenThere(HOME_NAME);
    for (const action of [unlockWith(PASSWORD), { kind: "unlock" } as const]) {
      const refused = await fromAir(() => f.settings.action(action));
      expect(refused.message, JSON.stringify(action)).toBe(screenThere);
      expect(refused.availability).toBe("locked");
    }
    expect(f.prompt).not.toHaveBeenCalled();
    expect(f.custody.state).toBe("locked");
  });

  it("never runs the store's prompt for a window, even on a GNOME Keyring home", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    f.custody.state = "locked";
    const refused = await fromAir(() => f.settings.action({ kind: "unlock" }));
    expect(refused.message).toBe(SECRETS_KEYRING_WORDS.screenThere(HOME_NAME));
    expect(f.prompt).not.toHaveBeenCalled();
  });

  it("says so on its own Unlock when it has no screen, and opens no prompt", async () => {
    const f = fixture({ screen: false });
    await f.settings.put(INPUT);
    f.custody.state = "locked";
    const own = await f.settings.action({ kind: "unlock" });
    expect(own.message).toBe(SECRETS_KEYRING_WORDS.noScreen(true));
    f.keyring.gnome = false;
    const other = await f.settings.action({ kind: "unlock" });
    expect(other.message).toBe(SECRETS_KEYRING_WORDS.noScreen(false));
    expect(f.prompt).not.toHaveBeenCalled();
    expect(other.availability).toBe("locked");
  });

  it("keeps its own Unlock's prompt where the desktop session has a screen", async () => {
    const f = fixture({ screen: true });
    await f.settings.put(INPUT);
    f.custody.state = "locked";
    const own = await f.settings.action({ kind: "unlock" });
    expect(f.prompt).toHaveBeenCalledTimes(1);
    expect(own.message).toBeNull();
    expect(own.availability).toBe("available");
  });
});
