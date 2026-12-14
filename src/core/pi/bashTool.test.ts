import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { createEventBashTool, type EventBashInput } from "./bashTool";

describe("the crewmate's event-driven bash", () => {
  it("takes the line the record shows for a command, and runs the command alone", async () => {
    const ran: EventBashInput[] = [];
    const tool = createEventBashTool(async (input) => {
      ran.push(input);
      return { kind: "done", exitCode: 0, output: "ok" };
    });
    const parameters = tool.parameters as {
      properties: Record<string, { type?: string }>;
      required?: string[];
    };
    expect(parameters.properties.description?.type).toBe("string");
    expect(parameters.required ?? []).not.toContain("description");

    const result = await tool.execute(
      "c1",
      { command: "pnpm test", description: "Run the unit tests" },
      undefined,
      undefined,
      {} as ExtensionToolContext,
    );
    expect(ran).toEqual([{ command: "pnpm test" }]);
    expect(result.content).toEqual([{ type: "text", text: "exit 0\nok" }]);
  });

  // INF-11899 part H: the receipt names the command that stops the job, only
  // in a shell that has it.
  it.each([
    {
      shell: "has the load command",
      stoppable: true,
      text: "Still running as background job 30d411a0; you will receive the result when it exits. To stop it early, run `infinitary-load-axi cancel 30d411a0`. Output so far:\nRUN v4.1.12",
    },
    {
      shell: "lacks the load command",
      stoppable: false,
      text: "Still running as background job 30d411a0; you will receive the result when it exits. Output so far:\nRUN v4.1.12",
    },
  ])("hands back a job's receipt in a shell that $shell", async ({ stoppable, text }) => {
    const tool = createEventBashTool(
      async () => ({ kind: "job", jobId: "30d411a0", tail: "RUN v4.1.12" }),
      stoppable,
    );
    const result = await tool.execute(
      "c1",
      { command: "pnpm check:changed && pnpm test:repeats" },
      undefined,
      undefined,
      {} as ExtensionToolContext,
    );
    expect(result.content).toEqual([{ type: "text", text }]);
  });
});
