import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { CLAUDE_ACCESS_ACCOUNT_LABEL } from "@shared/claudeAccess";
import type { AuthNotice, AuthPromptView } from "@shared/providers";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { ClaudeAccessRead } from "../claude/claudeAccess";
import type { ClaudeStoreRead } from "../claude/claudeQuota";
import type { HostKeychain, HostKeychainOutcome } from "../host";
import { appPathsFor } from "../paths";
import type { AuthInteractionBridge } from "../pi/piAuth";

/**
 * Claude accounts inside the vault: each signs in into a Claude Code folder
 * of its own beside the terminal's, sitting next to Pi accounts that get a
 * per-account store. The Pi runtime is faked the same way
 * accountVault.test.ts fakes it.
 */

vi.mock("@earendil-works/pi-coding-agent", () => ({
  ModelRuntime: {
    create: vi.fn(async (options: { authPath: string }) => ({
      login: vi.fn(async (providerId: string) => {
        writeFileSync(options.authPath, JSON.stringify({ [providerId]: { type: "oauth" } }));
      }),
      logout: vi.fn(async () => {}),
      hasConfiguredAuth: () => existsSync(options.authPath),
      checkAuth: async () =>
        existsSync(options.authPath) ? { type: "oauth" as const } : undefined,
      isUsingOAuth: () => true,
      getAuth: vi.fn(async () => ({ auth: { apiKey: "resolved-token" } })),
      getAvailableSnapshot: () => [{ provider: "openai-codex", id: "gpt-5.5" }],
      getModel: () => undefined,
      getModels: () => [],
    })),
  },
}));

const { AccountVault } = await import("../pi/accountVault");
const { ClaudeAuthBackend } = await import("../claude/claudeAuth");
const { claudeAvailableModels } = await import("../claude/claudeModels");
const { PiAccountBackend } = await import("../pi/piAccountBackend");

const fakeClaudeClient = async (
  args: string[],
  configDir: string,
): Promise<{ code: number; stdout: string; stderr: string }> => {
  const marker = join(configDir, "credential");
  if (args[1] === "login") {
    writeFileSync(marker, "opaque");
    return { code: 0, stdout: "", stderr: "" };
  }
  if (args[1] === "logout") {
    writeFileSync(marker, "");
    return { code: 0, stdout: "", stderr: "" };
  }
  const loggedIn = existsSync(marker) && readFileSync(marker, "utf8").length > 0;
  return {
    code: loggedIn ? 0 : 1,
    stdout: JSON.stringify({
      loggedIn,
      authMethod: "claude.ai",
      ...(loggedIn ? { email: "kun@example.com", subscriptionType: "max" } : {}),
    }),
    stderr: "",
  };
};

/** File-only evidence so tests never read the developer's Keychain. */
const fileStore = async (configDir: string): Promise<ClaudeStoreRead> => {
  const marker = join(configDir, "credential");
  const present = existsSync(marker) && readFileSync(marker, "utf8").length > 0;
  return present
    ? {
        state: "present" as const,
        auth: { accessToken: "fixture-token", subscriptionType: "max" },
        identity: { label: "kun@example.com" },
      }
    : { state: "absent" };
};

/**
 * The terminal's Claude folder, nested so each account's own folder, which
 * goes beside it, lands inside the scratch directory and is removed with it.
 */
function terminalFolder(): string {
  const dir = join(scratchDir("infinitary-claude-default-"), ".claude");
  mkdirSync(dir, { mode: 0o700 });
  return dir;
}

/** Where a vault account's own folder goes, from its id (`acct_<rest>`). */
function ownFolderOf(store: string, accountId: string): string {
  return join(dirname(store), `.claude-infinitary-${accountId.slice("acct_".length)}`);
}

function vault(access: () => Promise<ClaudeAccessRead> = async () => ({})) {
  const paths = appPathsFor(scratchDir("infinitary-claude-vault-"));
  const store = terminalFolder();
  return {
    paths,
    store,
    vault: AccountVault.create(paths, {
      pi: new PiAccountBackend(),
      backends: [
        new ClaudeAuthBackend({
          run: fakeClaudeClient,
          available: () => true,
          configDir: () => store,
          readStore: fileStore,
          access,
        }),
      ],
      modelsForAccount: ({ providerId }) =>
        providerId === CLAUDE_PROVIDER_ID ? claudeAvailableModels() : [],
    }),
  };
}

function bridge(): AuthInteractionBridge {
  const notices: AuthNotice[] = [];
  const prompts: AuthPromptView[] = [];
  return {
    prompt: async (prompt: AuthPromptView) => {
      prompts.push(prompt);
      return "answer";
    },
    notify: (notice: AuthNotice) => notices.push(notice),
    openExternal: async () => {},
  };
}

describe("Claude accounts in the vault", () => {
  it("adds one into its own 0700 store and labels it from the reported identity", async () => {
    const { paths, vault: subject } = vault();
    const account = await subject.add(CLAUDE_PROVIDER_ID, "oauth", bridge());

    const dir = join(paths.accountsDir, CLAUDE_PROVIDER_ID, account.id);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(account.kind).toBe("subscription_oauth");
    // Claude knows who signed in, so the row starts with a name that means
    // something instead of "Personal".
    expect(account.label).toBe("kun@example.com");
    expect((await subject.status(account.id)).connected).toBe(true);
  });

  it("binds an account still on the terminal's login as the machine's default login - never a credential, never a vault config dir", async () => {
    const { paths, vault: subject } = vault();
    const account = await subject.add(CLAUDE_PROVIDER_ID, "oauth", bridge());
    // As an account connected before accounts had folders of their own.
    rmSync(join(paths.accountsDir, CLAUDE_PROVIDER_ID, account.id, "claude-folder.json"));

    const binding = subject.binding(account.id);
    expect(binding).toEqual({ via: "default-login" });
    expect(JSON.stringify(binding)).not.toContain("opaque");
    // The vault still keeps a bookkeeping directory; it is not the login.
    expect(statSync(join(paths.accountsDir, CLAUDE_PROVIDER_ID, account.id)).mode & 0o777).toBe(
      0o700,
    );
  });

  it("connects a second Claude account into a folder of its own, and removing one signs out only its folder", async () => {
    const { paths, store, vault: subject } = vault();
    writeFileSync(join(store, "credential"), "the-terminal-login");
    const first = await subject.add(CLAUDE_PROVIDER_ID, "oauth", bridge());
    const second = await subject.add(CLAUDE_PROVIDER_ID, "oauth", bridge());
    expect(subject.list(CLAUDE_PROVIDER_ID).map((row) => row.id)).toEqual([first.id, second.id]);
    expect(subject.binding(first.id)).toEqual({
      via: "own-folder",
      configDir: ownFolderOf(store, first.id),
    });
    expect(subject.binding(second.id)).toEqual({
      via: "own-folder",
      configDir: ownFolderOf(store, second.id),
    });

    const firstDir = join(paths.accountsDir, CLAUDE_PROVIDER_ID, first.id);
    await subject.remove(first.id);

    expect(existsSync(firstDir)).toBe(false);
    expect(existsSync(ownFolderOf(store, first.id))).toBe(false);
    expect(subject.list(CLAUDE_PROVIDER_ID).map((row) => row.id)).toEqual([second.id]);
    expect(readFileSync(join(ownFolderOf(store, second.id), "credential"), "utf8")).toBe("opaque");
    expect(readFileSync(join(store, "credential"), "utf8")).toBe("the-terminal-login");
  });

  it("refuses the same Claude login twice, and removes the folder it signed in to", async () => {
    const paths = appPathsFor(scratchDir("infinitary-claude-vault-"));
    const store = terminalFolder();
    const subject = AccountVault.create(paths, {
      pi: new PiAccountBackend(),
      backends: [
        new ClaudeAuthBackend({
          run: fakeClaudeClient,
          available: () => true,
          configDir: () => store,
          // Every sign-in lands on the one Claude account the stamp names.
          readStore: async (configDir) => {
            const read = await fileStore(configDir);
            return read.state === "present"
              ? { ...read, identity: { ...read.identity, accountUuid: "account-a" } }
              : read;
          },
        }),
      ],
    });
    const first = await subject.add(CLAUDE_PROVIDER_ID, "oauth", bridge());

    await expect(subject.add(CLAUDE_PROVIDER_ID, "oauth", bridge())).rejects.toThrow(
      "This Claude account is already connected. To add another, sign in to a different Claude account.",
    );
    expect(subject.list(CLAUDE_PROVIDER_ID).map((row) => row.id)).toEqual([first.id]);
    const firstFolder = ownFolderOf(store, first.id);
    expect(readFileSync(join(firstFolder, "credential"), "utf8")).toBe("opaque");
    const folders = readdirSync(dirname(store)).filter((name) =>
      name.startsWith(".claude-infinitary-"),
    );
    expect(folders.map((name) => join(dirname(store), name))).toEqual([firstFolder]);
  });

  it("keeps a Claude account out of Pi's runtime and out of the quota sensor", async () => {
    const { vault: subject } = vault();
    const account = await subject.add(CLAUDE_PROVIDER_ID, "oauth", bridge());

    // A default-login account has no in-process Pi runtime to hand out, and
    // never resolves a credential for the HTTP sensor: Infinitary holds nothing.
    expect(() => subject.runtimeFor(account.id)).toThrow(/does not run on Pi/);
    await expect(subject.resolveForQuota(account.id)).resolves.toBeUndefined();
  });

  it("contributes the subscription's models once it is connected", async () => {
    const { vault: subject } = vault();
    const account = await subject.add(CLAUDE_PROVIDER_ID, "oauth", bridge());
    await subject.status(account.id);

    const models = subject.availableModels();
    expect(models).toContainEqual(
      expect.objectContaining({ provider: CLAUDE_PROVIDER_ID, id: "claude-opus-5-5" }),
    );

    subject.setEnabled(account.id, false);
    expect(subject.availableModels()).toEqual([]);
  });

  it("leaves nothing behind when a sign-in fails", async () => {
    const paths = appPathsFor(scratchDir("infinitary-claude-vault-"));
    const store = terminalFolder();
    const failing = AccountVault.create(paths, {
      pi: new PiAccountBackend(),
      backends: [
        new ClaudeAuthBackend({
          run: async (args) =>
            args[1] === "status"
              ? { code: 1, stdout: JSON.stringify({ loggedIn: false }), stderr: "" }
              : { code: 1, stdout: "", stderr: "Sign-in was cancelled." },
          available: () => true,
          configDir: () => store,
          readStore: async () => ({ state: "absent" }),
        }),
      ],
    });
    await expect(failing.add(CLAUDE_PROVIDER_ID, "oauth", bridge())).rejects.toThrow(
      "Sign-in was cancelled.",
    );
    expect(failing.list()).toEqual([]);
    expect(existsSync(join(paths.accountsDir, CLAUDE_PROVIDER_ID))).toBe(false);
  });
});

/**
 * An account signed in with a subscription before the update finds Claude
 * Code's settings naming access of their own (the captain on the review:
 * "On update, matching Claude Code, with the account row and release note
 * saying so"). The client signs in with that access from then on, so the
 * row stops naming the subscription's email and says where the access is.
 */
describe("an existing Claude account when Claude Code's settings set up access", () => {
  it("switches to a token command on the next reading, renamed for the access", async () => {
    let read: ClaudeAccessRead = {};
    const { vault: subject } = vault(async () => read);
    const account = await subject.add(CLAUDE_PROVIDER_ID, "oauth", bridge());
    expect(account.label).toBe("kun@example.com");

    read = { access: { source: "organization", digest: "0123456789abcdef" } };
    await subject.status(account.id, { refresh: true });
    const [view] = await subject.views();
    expect(view).toMatchObject({
      label: CLAUDE_ACCESS_ACCOUNT_LABEL,
      access: "organization",
      connected: true,
    });
    expect(view?.identity).toBeUndefined();
  });

  it("names a new account for the access when it connects on one", async () => {
    const { vault: subject } = vault(async () => ({
      access: { source: "claude-settings", digest: "0123456789abcdef" },
    }));
    const account = await subject.add(CLAUDE_PROVIDER_ID, "oauth", bridge());
    expect(account.label).toBe(CLAUDE_ACCESS_ACCOUNT_LABEL);
  });

  it("keeps the subscription's email when only an address is set, and names whose it is", async () => {
    let read: ClaudeAccessRead = {};
    const { vault: subject } = vault(async () => read);
    const account = await subject.add(CLAUDE_PROVIDER_ID, "oauth", bridge());

    read = { gateway: "claude-settings" };
    await subject.status(account.id, { refresh: true });
    const [view] = await subject.views();
    expect(view).toMatchObject({
      label: "kun@example.com",
      identity: "kun@example.com",
      gateway: "claude-settings",
    });
    expect(view?.access).toBeUndefined();
  });
});

/**
 * The real store read (`readClaudeStore`) over a Keychain whose
 * attribute probe fails - a denied or timed-out read - behind the vault's
 * own entry points: Connect (`add`) and the row's Sign in (`signIn`), on a
 * computer that runs work. Every account there signs in into a new folder
 * of its own (INF-8204, the captain's claude-folder answer), so Connect
 * never signs in over the terminal's login, read or not. The row's Sign in
 * shows only after Anthropic refused the saved sign-in, so it runs Claude's
 * own login in that folder whether or not its store reads now (INF-2319).
 */
describe("signing in over a login Infinitary cannot read, on a computer that runs work", () => {
  function unreadableVault(options: { clientSignedIn?: boolean } = {}) {
    const paths = appPathsFor(scratchDir("infinitary-claude-vault-"));
    const store = terminalFolder();
    const calls: string[][] = [];
    const keychain: HostKeychain & { presence: HostKeychainOutcome } = {
      presence: { kind: "failed", code: -25308, message: "User interaction is not allowed." },
      findGenericPassword: async () => keychain.presence,
      readGenericPassword: async () =>
        keychain.presence.kind === "found"
          ? {
              kind: "value",
              value: JSON.stringify({ claudeAiOauth: { accessToken: "fixture-token" } }),
            }
          : keychain.presence,
    };
    const subject = AccountVault.create(paths, {
      pi: new PiAccountBackend(),
      backends: [
        new ClaudeAuthBackend({
          run: async (args, configDir) => {
            calls.push(args);
            if (options.clientSignedIn && args[1] === "status") {
              return {
                code: 0,
                stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai" }),
                stderr: "",
              };
            }
            return fakeClaudeClient(args, configDir);
          },
          available: () => true,
          configDir: () => store,
          keychain,
          pasteCode: true,
        }),
      ],
    });
    const vendorSignIns = () => calls.filter((args) => args[1] === "login").length;
    return { paths, store, keychain, subject, vendorSignIns };
  }

  it("Connect signs in into a new folder of its own and leaves the terminal's unread login", async () => {
    const { store, subject, vendorSignIns } = unreadableVault();

    const account = await subject.add(CLAUDE_PROVIDER_ID, "oauth", bridge());
    expect(vendorSignIns()).toBe(1);
    expect(existsSync(join(ownFolderOf(store, account.id), "credential"))).toBe(true);
    expect(existsSync(join(store, "credential"))).toBe(false);
    expect(subject.list(CLAUDE_PROVIDER_ID).map((row) => row.id)).toEqual([account.id]);
  });

  it("the row's Sign in runs Claude's own login over it, since Anthropic refused that one", async () => {
    const { keychain, subject, vendorSignIns } = unreadableVault();
    // Connected while the store answered; then the read starts failing.
    keychain.presence = { kind: "absent" };
    const account = await subject.add(CLAUDE_PROVIDER_ID, "oauth", bridge());
    expect(vendorSignIns()).toBe(1);
    keychain.presence = { kind: "failed", message: "The Keychain read timed out." };

    await subject.signIn(account.id, bridge());
    expect(vendorSignIns()).toBe(2);
    expect(subject.list(CLAUDE_PROVIDER_ID).map((row) => row.id)).toEqual([account.id]);
  });

  it("signs a new account in even when Claude reads the terminal's login as signed in", async () => {
    const { subject, vendorSignIns } = unreadableVault({ clientSignedIn: true });

    const account = await subject.add(CLAUDE_PROVIDER_ID, "oauth", bridge());
    expect(vendorSignIns()).toBe(1);
    expect(subject.list(CLAUDE_PROVIDER_ID).map((row) => row.id)).toEqual([account.id]);
  });

  it("a store that answers 'nothing here' still gets the first-time sign-in", async () => {
    const { keychain, store, subject, vendorSignIns } = unreadableVault();
    keychain.presence = { kind: "absent" };

    const account = await subject.add(CLAUDE_PROVIDER_ID, "oauth", bridge());
    expect(vendorSignIns()).toBe(1);
    expect(existsSync(join(ownFolderOf(store, account.id), "credential"))).toBe(true);
  });
});

describe("status reads from the current store", () => {
  it("INF-2320: polling and explicit status refresh read the store without a refreshing client", async () => {
    let calls = 0;
    const paths = appPathsFor(scratchDir("infinitary-claude-vault-"));
    const store = terminalFolder();
    const counting = AccountVault.create(paths, {
      pi: new PiAccountBackend(),
      backends: [
        new ClaudeAuthBackend({
          run: async (args, configDir) => {
            if (args[1] !== "login") calls += 1;
            return fakeClaudeClient(args, configDir);
          },
          available: () => true,
          configDir: () => store,
          readStore: fileStore,
        }),
      ],
    });
    const account = await counting.add(CLAUDE_PROVIDER_ID, "oauth", bridge());
    const afterAdd = calls;

    await Promise.all(Array.from({ length: 10 }, () => counting.status(account.id)));
    await counting.views();
    expect(calls).toBe(afterAdd);

    // Refresh rereads current facts; it is not permission to rotate the credential.
    await counting.status(account.id, { refresh: true });
    expect(calls).toBe(afterAdd);
  });
});
