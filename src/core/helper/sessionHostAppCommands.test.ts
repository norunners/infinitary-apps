import { describe, expect, it } from "vitest";
import { placed, sessionHostHooks } from "../../../tests/helpers/sessionHostWorld";
import { isBridgedAppTool } from "../axi/appToolRegistry";
import type { SessionHostOptions } from "./sessionHost";

// Intent: INF-9584's approved plan, part 6 (`switch`): with a runtime's switch
// on, a crewmate with a shell on every computer is served no bridged app tool;
// on a computer that runs work, the home's spec asks for commands and that
// computer grants them to the conversation's shell instead.

sessionHostHooks();

function channel() {
  const granted: string[][] = [];
  const commands: NonNullable<SessionHostOptions["commands"]> = {
    grant: () => ({ shell: { env: {}, path: [] } }),
    grantAppTools: (_task, tools) => {
      granted.push(tools.map((tool) => tool.name));
      return { env: { INFINITARY_AXI_KEY: "/channel/key" }, path: ["/app/axi-bin"] };
    },
    close: () => {},
  };
  return { commands, granted };
}

describe("a conversation on a computer that runs work", () => {
  it("holds its bridged tools only as shell commands when the home asks for commands", async () => {
    const { commands, granted } = channel();
    const at = await placed({ commands });
    at.spec.appCommands = true;
    await at.open();
    const served = at.opened[0]?.tools?.map((tool) => tool.name) ?? [];
    const bridged = at.spec.tools.filter(isBridgedAppTool);
    expect(served.filter(isBridgedAppTool)).toEqual([]);
    expect(served.toSorted()).toEqual(
      at.spec.tools.filter((name) => !isBridgedAppTool(name)).toSorted(),
    );
    expect(granted.map((names) => names.toSorted())).toEqual([bridged.toSorted()]);
    expect(at.opened[0]?.shell?.path).toContain("/app/axi-bin");
  });

  it("serves its bridged tools and grants them to its shell too when the home asks for tools", async () => {
    const { commands, granted } = channel();
    const at = await placed({ commands });
    await at.open();
    const served = at.opened[0]?.tools?.map((tool) => tool.name) ?? [];
    const bridged = at.spec.tools.filter(isBridgedAppTool);
    expect(served.filter(isBridgedAppTool).toSorted()).toEqual(bridged.toSorted());
    expect(granted.map((names) => names.toSorted())).toEqual([bridged.toSorted()]);
  });
});
