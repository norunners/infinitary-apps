import { decode } from "@toon-format/toon";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CREWMATE_LOAD_LINE, CREWMATE_STOPS_LINE } from "../pi/piResources";
import { CREWMATE_SECRETS_LINE } from "../secrets/commandWords";
import { taskStopsCommand } from "../tasks/taskStops";
import { parseAxiArguments, runTaskAxiCli, type TaskAxiCli } from "./cli";
import { loadAxi } from "./loadCommands";
import { secretsAxi } from "./secretsCommands";
import { stopsAxi } from "./stopCommands";

const originalExitCode = process.exitCode;
afterEach(() => {
  process.exitCode = originalExitCode;
});

function fixture() {
  const connect = vi.fn(async () => ({ page: "Example" }));
  const run = vi.fn(async (args, context) => ({
    title: context.page,
    address: "https://example.com/",
    refs: 0,
    errors: 0,
    args,
    help: ["infinitary-browser-axi snapshot --full"],
  }));
  const tool: TaskAxiCli<{ page: string }> = {
    name: "infinitary-browser-axi",
    description: "This task's browser",
    version: "1.0.0",
    connect,
    bare: "the page as it is now",
    home: async (context) => ({
      title: context.page,
      refs: 0,
      help: ["infinitary-browser-axi open <url>"],
    }),
    commands: {
      snapshot: {
        usage: "snapshot [--from n] [--full]",
        description: "Read the page",
        flags: { "--from": "value", "--full": "switch" },
        run,
      },
    },
  };
  async function invoke(argv: string[]) {
    process.exitCode = 0;
    let text = "";
    await runTaskAxiCli(tool, argv, {
      write: (chunk) => {
        text += chunk;
      },
    });
    return { text, exitCode: process.exitCode };
  }
  return { run, connect, invoke };
}

describe("the isolated task AXI runtime", () => {
  it("shows content first at home and uses the SDK's compact output", async () => {
    const { invoke, connect } = fixture();
    const answer = await invoke([]);
    expect(answer.exitCode).toBe(0);
    expect(answer.text).toContain("title: Example");
    expect(answer.text).toContain("help[1]: infinitary-browser-axi open <url>");
    expect(connect).toHaveBeenCalledOnce();
  });

  it.for([["--help"], ["snapshot", "--help"], ["-v"]])(
    "serves %j without opening a connection",
    async (argv) => {
      const { invoke, connect } = fixture();
      expect((await invoke(argv)).exitCode).toBe(0);
      expect(connect).not.toHaveBeenCalled();
    },
  );

  it.for([
    ["snapshot", "--unknown"],
    ["snapshot", "--from"],
    ["snapshot", "--full", "--full"],
    ["toString"],
    ["__proto__"],
    ["setup", "hooks"],
    ["update"],
    ["update", "--check"],
    ["update", "--help"],
  ])("refuses %j on stdout without connecting or running a command", async (argv) => {
    const { invoke, connect, run } = fixture();
    const answer = await invoke(argv);
    expect(answer.exitCode).toBe(2);
    expect(answer.text).toContain("error:");
    expect(connect).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("lists valid flags when a flag is unknown", async () => {
    const { invoke } = fixture();
    expect((await invoke(["snapshot", "--bad"])).text).toContain(
      "Valid flags: --help, --from, --full",
    );
  });

  it("reports channel failures as SDK operational errors", async () => {
    const { connect, invoke } = fixture();
    connect.mockRejectedValueOnce(
      new Error("The captain holds this browser; wait for returned control"),
    );
    const answer = await invoke([]);
    expect(answer.exitCode).toBe(1);
    expect(answer.text).toContain("The captain holds this browser");
  });

  it("does not advertise an updater or hooks in global help", async () => {
    const { invoke } = fixture();
    const answer = await invoke(["--help"]);
    expect(answer.text).toContain("snapshot");
    expect(answer.text).not.toContain("update");
    expect(answer.text).not.toContain("hooks");
  });

  it("dispatches literal --help after the separator as content", async () => {
    const { invoke, run } = fixture();
    const answer = await invoke(["snapshot", "--", "--help"]);
    expect(answer.exitCode).toBe(0);
    expect(run).toHaveBeenCalledWith({ positional: ["--help"], flags: {} }, { page: "Example" });
  });

  it("accepts literal flags as content after the separator", () => {
    expect(parseAxiArguments(["--", "--full", "-text"])).toEqual({
      positional: ["--full", "-text"],
      flags: {},
    });
  });

  // INF-9559 piece E (captain approved): infinitary-stops-axi help carries the
  // keep-a-job rules verbatim alongside its existing description, and CREWMATE_STOPS_LINE points to it.
  it("carries the moved keep-a-job sentences verbatim in stops command help", async () => {
    const movedSentences = [
      "A job the captain's words ask to keep running after the task, such as a scheduled backup, is theirs, not scaffolding: register no stop for it.",
      "Set it up with the system's own scheduler as the account your shell runs as - a systemd user unit or timer on Linux, a launchd agent on a Mac, where cron cannot read protected folders such as Documents - never as a plain background program.",
      `Before you set it up, record a keep with \`infinitary-stops-axi keep --label "<the job>" --check '<command that checks it runs>' '<command that removes it>'\`; it answers a kept folder outside your working copy and temporary folder, which no close removes, so keep the job's script and files there and point the job at them.`,
      "A merge or an answer leaves the job running; a discard, cancel or failure runs its remove once.",
      "Keep a job only when the captain's words asked for it to keep running; otherwise ask on a card first.",
      "Your outcome card names the job, the computer it runs on, when it runs, how to check it and how to remove it.",
      "A step that needs an administrator, such as a system-wide unit or letting a job run while the captain is logged out, is one required action naming its one command, never a password asked for.",
    ];
    const tool = stopsAxi("1.0.0", async () => {
      throw new Error("help must not connect");
    });
    for (const argv of [["--help"], ["keep", "--help"]]) {
      process.exitCode = 0;
      let text = "";
      await runTaskAxiCli(tool, argv, {
        write: (chunk) => {
          text += chunk;
        },
      });
      expect(process.exitCode).toBe(0);
      const parsed = decode(text) as {
        description?: string;
        commands?: { command: string; description: string }[];
      };
      const description =
        argv[0] === "--help"
          ? parsed.commands?.find((entry) => entry.command === "keep")?.description
          : parsed.description;
      for (const sentence of movedSentences) {
        expect(description, `${argv.join(" ")} missing: ${sentence}`).toContain(sentence);
      }
      expect(description).toContain(
        "A merge or an answer leaves it running; a discard, cancel or failure runs its remove once, after the stops.",
      );
    }
    expect(CREWMATE_STOPS_LINE).toContain("`infinitary-stops-axi keep --help`");
    for (const sentence of movedSentences) {
      expect(CREWMATE_STOPS_LINE).not.toContain(sentence);
    }
  });

  // INF-9559 piece E (captain approved): infinitary-secrets-axi help carries the
  // ask, place and --how details verbatim alongside its existing description, and CREWMATE_SECRETS_LINE points to it.
  it("carries the moved secrets ask, place and --how sentences verbatim in secrets command help", async () => {
    const movedSentences = [
      "When the work needs a secret the captain has not kept, run `ask` with a short name and your reason, or `--replace` with the reference of one that stopped working: Infinitary draws its own field for the captain, and you hear once which reference was kept, never the value.",
      "A place is only a short label such as staging that tells two secrets of one name apart.",
      "When the captain must make or find the secret themselves, give `--how`: the clearest layout of how to get it, which its help describes.",
    ];
    const tool = secretsAxi("1.0.0", async () => {
      throw new Error("help must not connect");
    });
    for (const argv of [["--help"], ["ask", "--help"]]) {
      process.exitCode = 0;
      let text = "";
      await runTaskAxiCli(tool, argv, {
        write: (chunk) => {
          text += chunk;
        },
      });
      expect(process.exitCode).toBe(0);
      const parsed = decode(text) as {
        description?: string;
        commands?: { command: string; description: string }[];
      };
      const description =
        argv[0] === "--help"
          ? parsed.commands?.find((entry) => entry.command === "ask")?.description
          : parsed.description;
      for (const sentence of movedSentences) {
        expect(description, `${argv.join(" ")} missing: ${sentence}`).toContain(sentence);
      }
      expect(description).toContain(
        "Ask the captain to keep a secret, by name and reason, never a value: Infinitary draws its own field for them.",
      );
    }
    expect(CREWMATE_SECRETS_LINE).toContain("`infinitary-secrets-axi ask --help`");
    for (const sentence of movedSentences) {
      expect(CREWMATE_SECRETS_LINE).not.toContain(sentence);
    }
  });

  // The load command's top-level help holds how a declared run waits and what stays reserved, and
  // CREWMATE_LOAD_LINE names that help (docs/orchestrator-contract.md, "How a trim works"). It is the
  // top-level help because the launcher sends `run --help` to the native wrapper's usage.
  it("says in load command help how a declared run waits and what stays reserved", async () => {
    const tool = loadAxi("1.0.0", async () => {
      throw new Error("help must not connect");
    });
    process.exitCode = 0;
    let text = "";
    await runTaskAxiCli(tool, ["--help"], {
      write: (chunk) => {
        text += chunk;
      },
    });
    expect(process.exitCode).toBe(0);
    const parsed = decode(text) as {
      description?: string;
      commands?: { command: string; description: string }[];
    };
    expect(parsed.description).toContain(
      "The line never kills, pauses or slows running work; only cancel stops a run, and only one of this task's own.",
    );
    const run = parsed.commands?.find((entry) => entry.command === "run")?.description;
    expect(run).toContain("Wait in this computer's line, which this task shows,");
    expect(run).toContain(
      "Processors stay reserved until a complete reading covers verified launch, then measured load counts instead; memory growth stays reserved until the group exits.",
    );
    expect(CREWMATE_LOAD_LINE).toContain(
      "`infinitary-load-axi --help` says how a run waits and what stays reserved.",
    );
    expect(CREWMATE_LOAD_LINE).not.toContain("measured processor load");
  });

  // INF-10718 finding 6: crewmates ran `infinitary-stops-axi list` 51 times
  // and 49 were refused with only "Run `--help`". An unknown command names the
  // real commands, the closest one and what the bare command shows; `list`
  // answers as the bare command does, as `infinitary-secrets-axi list` does.
  describe("the stops command's list and unknown commands", () => {
    function stopsTool() {
      const folder = scratchDir("infinitary-stops-axi-");
      const store = taskStopsCommand(folder, () => 1_765_000_000_000);
      store.add({ label: "preview server on port 5173", command: "kill $(cat server.pid)" });
      store.add({ label: "iPhone 16 simulator", command: "xcrun simctl delete 3F2A" });
      const connect = vi.fn(async () => ({
        call: async (_command: string, op: string) => ({
          kind: "answer" as const,
          answer: op === "stops.list" ? store.list() : { refused: "invalid" as const },
        }),
      }));
      const tool = stopsAxi("1.0.0", connect);
      async function invoke(argv: string[]) {
        process.exitCode = 0;
        let text = "";
        await runTaskAxiCli(tool, argv, {
          write: (chunk) => {
            text += chunk;
          },
        });
        return { text, exitCode: process.exitCode };
      }
      return { invoke, connect };
    }

    it("answers list with the bare command's stops and their ids", async () => {
      const { invoke } = stopsTool();
      const bare = await invoke([]);
      const list = await invoke(["list"]);
      expect(list.exitCode).toBe(0);
      // The bare command's answer is the list under the SDK's home header.
      expect(bare.text.endsWith(list.text)).toBe(true);
      const parsed = decode(list.text) as {
        stops: { id: string; label: string }[];
      };
      expect(parsed.stops.map((stop) => [stop.id, stop.label])).toEqual([
        ["s1", "preview server on port 5173"],
        ["s2", "iPhone 16 simulator"],
      ]);
    });

    it("answers an unknown command with the commands, the closest one and the bare command, without connecting", async () => {
      const { invoke, connect } = stopsTool();
      const answer = await invoke(["lst"]);
      expect(answer.exitCode).toBe(2);
      expect(connect).not.toHaveBeenCalled();
      expect(decode(answer.text)).toEqual({
        error: "Unknown command: lst",
        code: "VALIDATION_ERROR",
        help: [
          "Commands: list, add, keep, drop, left, rerun, end",
          "Closest command: `infinitary-stops-axi list`",
          "`infinitary-stops-axi` alone shows this task's stops and keeps, with their ids",
          "`infinitary-stops-axi --help` describes each command",
        ],
      });
    });

    it.for([
      ["re", "rerun"],
      ["dorp", "drop"],
      ["stop", "drop"],
    ])("names %s's closest command as %s", async ([typed, closest]) => {
      const { invoke } = stopsTool();
      expect((await invoke([typed ?? ""])).text).toContain(
        `Closest command: \`infinitary-stops-axi ${closest}\``,
      );
    });
  });
});
