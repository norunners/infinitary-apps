import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveSettings } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  accessFlagSettings,
  assertClaudeWorkSettings,
  type ResolveClaudeSettings,
  readClaudeAccess,
  readClaudeBedrockSetup,
  readClaudeWorkSettings,
} from "./claudeAccess";

/**
 * What Infinitary reads of the Claude access an organization or the person
 * set up for Claude Code (INF-3449, the captain's words: "accept the
 * company's setup first" and, of the person's own settings, "Yes. Take the
 * gateway address and token command from the person's own Claude settings
 * too"). The reader is the client library's own, over a scratch Claude
 * folder holding the person's settings file the way Claude Code writes it.
 * The organization's tier is the library's server-managed payload, which it
 * merges into the same policy tier as the installed file: writing that
 * file needs administrator rights.
 */

/** A scratch Claude folder whose user settings file holds `settings`. */
function personalSettings(settings: Record<string, unknown>): void {
  const dir = scratchDir("infinitary-claude-access-");
  writeFileSync(join(dir, "settings.json"), `${JSON.stringify(settings, null, 2)}\n`);
  vi.stubEnv("CLAUDE_CONFIG_DIR", dir);
}

/**
 * The library's reader seeing only what a case planted: the scratch user
 * settings file and, when given, an organization's settings in its policy
 * tier (the library files that payload as a managed tier from `remote`). A
 * policy tier this computer's own organization installed stays out, so the
 * cases read the same on a managed computer.
 */
function planted(organization?: Record<string, unknown>): ResolveClaudeSettings {
  return async (options) => {
    const resolved = await resolveSettings({
      ...options,
      ...(organization ? { serverManagedSettings: organization } : {}),
    });
    return {
      ...resolved,
      sources: resolved.sources.filter(
        (tier) =>
          tier.source === "user" ||
          (organization !== undefined &&
            tier.source === "managed" &&
            tier.policyOrigin === "remote"),
      ),
    };
  };
}

function withOrganization(settings: Record<string, unknown>): ResolveClaudeSettings {
  return planted(settings);
}

/** A person's own settings as a gateway user writes them, with keys the app must leave alone. */
const OWN_GATEWAY = {
  apiKeyHelper: "~/bin/gateway-token --profile work",
  env: { ANTHROPIC_BASE_URL: "https://llm-gateway.example.com", DISABLE_TELEMETRY: "1" },
  model: "opus",
  hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "audit" }] }] },
  permissions: { allow: ["Bash(rm:*)"] },
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Claude access set up for Claude Code", () => {
  it("takes the token command and address from the person's own settings, and nothing else", async () => {
    personalSettings(OWN_GATEWAY);
    const read = await readClaudeAccess(planted());
    expect(read.access?.source).toBe("claude-settings");
    expect(accessFlagSettings(read)).toEqual({
      apiKeyHelper: "~/bin/gateway-token --profile work",
      env: { ANTHROPIC_BASE_URL: "https://llm-gateway.example.com" },
    });
  });

  it("names the organization when its tier sets a token command, over the person's own", async () => {
    personalSettings(OWN_GATEWAY);
    const read = await readClaudeAccess(
      withOrganization({
        apiKeyHelper: "/opt/corp/bin/claude-token",
        env: { ANTHROPIC_BASE_URL: "https://claude.corp.example.com" },
      }),
    );
    expect(read.access?.source).toBe("organization");
    // The person's own keys still ride flag settings; the client ranks the
    // organization's tier above them, so its own command and address win.
    expect(accessFlagSettings(read).apiKeyHelper).toBe("~/bin/gateway-token --profile work");
  });

  it("accepts an organization's setup when the person has no Claude settings at all", async () => {
    vi.stubEnv("CLAUDE_CONFIG_DIR", scratchDir("infinitary-claude-access-empty-"));
    const read = await readClaudeAccess(
      withOrganization({ apiKeyHelper: "/opt/corp/bin/claude-token" }),
    );
    expect(read.access?.source).toBe("organization");
    expect(accessFlagSettings(read)).toEqual({});
  });

  it("finds no access when no tier sets a token command", async () => {
    personalSettings({ env: { ANTHROPIC_BASE_URL: "https://proxy.example.com" }, model: "opus" });
    const read = await readClaudeAccess(planted());
    expect(read.access).toBeUndefined();
    // An address alone still reaches sessions, as it reaches Claude Code,
    // and the row names whose address the subscription's requests go to,
    // as the captain chose an account's row to say where its access comes
    // from.
    expect(accessFlagSettings(read)).toEqual({
      env: { ANTHROPIC_BASE_URL: "https://proxy.example.com" },
    });
    expect(read.gateway).toBe("claude-settings");
  });

  it("names the organization's address over the person's when neither sets a token command", async () => {
    personalSettings({ env: { ANTHROPIC_BASE_URL: "https://proxy.example.com" } });
    const read = await readClaudeAccess(
      withOrganization({ env: { ANTHROPIC_BASE_URL: "https://claude.corp.example.com" } }),
    );
    expect(read.access).toBeUndefined();
    expect(read.gateway).toBe("organization");
  });

  it("names no address when a token command is set, since the access already says where", async () => {
    personalSettings(OWN_GATEWAY);
    expect((await readClaudeAccess(planted())).gateway).toBeUndefined();
  });

  it("calls a changed token command a different access", async () => {
    personalSettings(OWN_GATEWAY);
    const before = await readClaudeAccess(planted());
    personalSettings({ ...OWN_GATEWAY, apiKeyHelper: "~/bin/other-token" });
    const after = await readClaudeAccess(planted());
    expect(after.access?.digest).not.toBe(before.access?.digest);
  });

  it("reads as no access when the settings cannot be read", async () => {
    const read = await readClaudeAccess(async () => {
      throw new Error("plutil failed");
    });
    expect(read).toEqual({});
  });
});

it("blocks managed Bedrock and unreadable policy at the shared Claude work boundary (INF-4973)", async () => {
  await expect(
    assertClaudeWorkSettings(planted({ env: { CLAUDE_CODE_USE_BEDROCK: "1" } })),
  ).rejects.toThrow("send work to Amazon Bedrock");
  await expect(
    assertClaudeWorkSettings(async () => {
      throw new Error("unreadable");
    }),
  ).rejects.toThrow("could not confirm");
  await expect(assertClaudeWorkSettings(planted())).resolves.toBeUndefined();
});

// INF-12340's reproduction of #877: the client applies its organization's server-managed
// policy from its own copy in the account's folder, which the library's reader leaves
// unread, so the policy read before each start hands that copy over.
it("reads the organization's policy from the account's own copy, and a copy the client cannot read as none", async () => {
  const copy = (text?: string) => {
    const dir = scratchDir("infinitary-claude-remote-copy-");
    if (text !== undefined) writeFileSync(join(dir, "remote-settings.json"), text);
    return dir;
  };
  const read = (dir: string) => readClaudeWorkSettings(resolveSettings, dir);
  await expect(
    read(copy(JSON.stringify({ permissions: { disableBypassPermissionsMode: "disable" } }))),
  ).resolves.toMatchObject({ bypassOff: true, autoOff: false });
  // What this computer's own policy tier says, whatever it holds.
  const none = await read(copy());
  for (const unreadable of ["{ not json", "[]", "null"])
    await expect(read(copy(unreadable)), unreadable).resolves.toEqual(none);
});

/**
 * The approved Bedrock plan's extra: a Bedrock sign-in starts from the
 * address, region and profile Claude Code's Bedrock settings name, and
 * whether they skip AWS auth, read from the organization's tier and the
 * person's own, and never a key.
 */
describe("Claude Code's Amazon Bedrock settings", () => {
  const OWN_BEDROCK = {
    env: {
      CLAUDE_CODE_USE_BEDROCK: "1",
      ANTHROPIC_BEDROCK_BASE_URL: "https://bedrock.example.com",
      AWS_REGION: "us-east-1",
      AWS_PROFILE: "work",
      AWS_BEARER_TOKEN_BEDROCK: "disposable-settings-key",
      AWS_ACCESS_KEY_ID: "AKIDSETTINGS",
      AWS_SECRET_ACCESS_KEY: "disposable-settings-secret",
    },
  };

  it("takes the address, region and profile from the person's own settings, and never a key", async () => {
    personalSettings(OWN_BEDROCK);
    expect(await readClaudeBedrockSetup(planted())).toEqual({
      source: "claude-settings",
      address: "https://bedrock.example.com",
      region: "us-east-1",
      profile: "work",
    });
  });

  it("lets the organization's values win, naming it only when every filled value is its own", async () => {
    personalSettings(OWN_BEDROCK);
    const setup = await readClaudeBedrockSetup(
      withOrganization({
        env: {
          CLAUDE_CODE_USE_BEDROCK: "true",
          ANTHROPIC_BEDROCK_BASE_URL: "https://llm.corp.example",
          CLAUDE_CODE_SKIP_BEDROCK_AUTH: "1",
        },
      }),
    );
    // The region and profile came from the person's own file, so the organization is not credited.
    expect(setup).toEqual({
      source: "claude-settings",
      address: "https://llm.corp.example",
      region: "us-east-1",
      profile: "work",
      skipAuth: true,
    });
    personalSettings({});
    expect(
      await readClaudeBedrockSetup(
        withOrganization({
          env: { CLAUDE_CODE_USE_BEDROCK: "1", AWS_REGION: "eu-west-1" },
        }),
      ),
    ).toEqual({ source: "organization", region: "eu-west-1" });
  });

  it("reads nothing when no tier turns Bedrock on, or the settings cannot be read", async () => {
    personalSettings({ env: { ...OWN_BEDROCK.env, CLAUDE_CODE_USE_BEDROCK: "0" } });
    expect(await readClaudeBedrockSetup(planted())).toBeUndefined();
    expect(
      await readClaudeBedrockSetup(async () => {
        throw new Error("plutil failed");
      }),
    ).toBeUndefined();
  });
});
