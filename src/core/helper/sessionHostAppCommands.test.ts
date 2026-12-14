import { describe, expect, it } from "vitest";
import { placed, sessionHostHooks } from "../../../tests/helpers/sessionHostWorld";
import { isBridgedAppTool } from "../axi/appToolRegistry";
import { CONTRACT_CHANGES, changesWithout } from "../connection/contractChanges";
import type { SessionHostOptions } from "./sessionHost";

// Intent: INF-9584's approved plan, part 6 (`switch`): with a runtime's switch
// on, a crewmate with a shell on every computer is served no bridged app tool;
// on a computer that runs work, the home's spec asks for commands and that
// computer grants them to the conversation's shell instead.

sessionHostHooks();

function channel() {
  const granted: string[][] = [];
  const homes: (((command: string) => Promise<Record<string, unknown>>) | undefined)[] = [];
  const commands: NonNullable<SessionHostOptions["commands"]> = {
    grant: () => ({ shell: { env: {}, path: [] } }),
    grantAppTools: (_task, tools, appHome) => {
      granted.push(tools.map((tool) => tool.name));
      homes.push(appHome);
      return { env: { INFINITARY_AXI_KEY: "/channel/key" }, path: ["/app/axi-bin"] };
    },
    close: () => {},
  };
  return { commands, granted, homes };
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

// Intent: INF-11366's approved plan, part 3, gap 2: the bare task command
// there shows the task's state as it does at the home, read from the home
// (`task-command-facts.md`).
describe("a bare task command on a computer that runs work", () => {
  // The facts the home's `appCommandHome` answers for `tasks`: its own task's row.
  const FACTS = { task: { key: "INF-7", title: "Fix the footer", status: "running" } };

  it("reads the home's facts for the bare command when the home lists task-command-facts", async () => {
    const { commands, homes } = channel();
    const at = await placed({ commands, homeChanges: CONTRACT_CHANGES.names });
    at.home.answer("inf:work:task-command-facts", { facts: FACTS });
    at.spec.appCommands = true;
    await at.open();
    const appHome = homes[0];
    expect(appHome).toBeDefined();
    expect(await appHome?.("tasks")).toEqual(FACTS);
  });

  // docs/axi-commands.md: with the home out of reach the bare command shows its verbs alone,
  // answered well inside the command's own limit rather than parked as busy.
  it("shows only the verbs when the home does not answer in time", {
    timeout: 20_000,
  }, async () => {
    const { commands, homes } = channel();
    const at = await placed({ commands, homeChanges: CONTRACT_CHANGES.names });
    const held = at.home.hold("inf:work:task-command-facts");
    at.spec.appCommands = true;
    await at.open();
    const started = Date.now();
    expect(await homes[0]?.("tasks")).toEqual({});
    // The bare command's process is stopped at 60 seconds (`PROCESS_BOUND_MS`).
    expect(Date.now() - started).toBeLessThan(15_000);
    held.open();
  });

  it("serves only the verbs when the home is older", async () => {
    const { commands, homes } = channel();
    const at = await placed({ commands, homeChanges: changesWithout("task-command-facts") });
    at.spec.appCommands = true;
    await at.open();
    expect(homes).toEqual([undefined]);
  });
});
