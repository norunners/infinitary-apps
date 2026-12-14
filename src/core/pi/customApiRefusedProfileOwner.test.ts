// Intent: outside issues #328 and #352, as INF-9929's approved plan (part
// strict-reasoning) answers them: when a server refuses the settings a line's
// profile sends and answers the same request without them, Save says so at
// that line's Reasoning field, and the person's one press to Find when
// checking works even on a line whose model has an exact profile.
import type { CustomApiConnectInput } from "@shared/customApi";
import { afterEach, describe, expect, it } from "vitest";
import {
  type StrictMessagesServer,
  startStrictMessages,
} from "../../../tests/helpers/strictClaudeMessages";
import { input, vault } from "./customApiAccountsFixture";

const servers: StrictMessagesServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

function connect(
  baseUrl: string,
  line: Partial<CustomApiConnectInput["models"][number]>,
): CustomApiConnectInput {
  const { mode: _mode, ...rest } = input(baseUrl, "anthropic-messages");
  return {
    ...rest,
    models: [{ id: "claude-opus-4-8", context: 200_000, output: 32_000, ...line }],
  };
}

describe("a profile a Messages server refuses, through the account owner", () => {
  it("names the refusal of the profile's settings, then finds the model's reasoning on the person's pick", async () => {
    const server = await startStrictMessages({ refuses: ["thinking", "output_config"] });
    servers.push(server);
    const world = vault();
    const picked = await world.vault.customConnect(
      connect(server.baseUrl, { reasoningProfile: "anthropic/claude-opus-4-8" }),
    );
    const draftId = picked.view?.draftId ?? "";
    const refused = (await world.vault.customCheck(draftId, "claude-opus-4-8")).models[0];
    expect(refused).toMatchObject({
      checked: false,
      reasoningProfile: "anthropic/claude-opus-4-8",
      category: "server",
      status: 400,
      reason: "thinking: Extra inputs are not permitted",
      settingsRefused: true,
    });

    const before = server.requests.length;
    const found = await world.vault.customConnect({
      ...connect(server.baseUrl, { reasoningChoice: "find", cacheRetention: "none" }),
      sourceDraftId: draftId,
    });
    const after = (await world.vault.customCheck(found.view?.draftId ?? "", "claude-opus-4-8"))
      .models[0];
    expect(after).toMatchObject({ checked: true });
    expect(after?.settingsRefused).toBeUndefined();
    // Find's probe of Messages' own setting is what the server refused this time.
    expect(server.requests.slice(before).some(({ body }) => "thinking" in body)).toBe(true);
  });
});
