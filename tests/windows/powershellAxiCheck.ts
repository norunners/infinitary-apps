import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { AxiChannel } from "../../src/core/axi/channel";
import { CREW_REFUSED, openCommandDoor } from "../../src/core/axi/commandDoor";
import { openLocalDoor } from "../../src/core/connection/localDoor";
import { createKeyIdentity } from "../../src/core/devices/identity";
import type { CoreDispatch } from "../../src/core/dispatcher";
import { hostEnv, withTaskShell } from "../../src/core/hostEnv";
import { LoadLine } from "../../src/core/placed/loadLine";
import { readProcesses } from "../../src/core/placed/processResources";
import { ShellGroups } from "../../src/core/placed/shellGroups";
import { windowsJobs } from "../../src/core/placed/windowsProcesses";
import { forkChildProcess } from "../../src/core/sql/forkChildProcess";
import { bundleAxiProcess } from "../helpers/axiProcessBundle";
import { scratchDir } from "../helpers/scratchDirs";

export type PowerShellTarget = { name: string; exe: string };

export type PowerShellAxiReport = {
  shells: Array<{
    name: string;
    version: string;
    crewCommands: Record<string, string>;
    stopsStatus: number;
    captainGetCommand: string;
    captainDoorStatus: number;
    captainDoorStdout: string;
    jsonCall: { name: string; action: string; input: unknown; reason?: string };
    askAheadRows: unknown;
    malformedJsonStatus: number;
    chainedMetaStatus: number;
    heavyRun: { pid: number; exitCode: number | null; loadGroup: number; crewShellJobs: number[] };
    cancelledRun: { listing: string; cancel: string; exitCode: number | null; ended: string };
  }>;
};

const CREW_COMMANDS = [
  "infinitary-browser-axi",
  "infinitary-card-axi",
  "infinitary-change-axi",
  "infinitary-feedback-axi",
  "infinitary-files-axi",
  "infinitary-forge-axi",
  "infinitary-integrations-axi",
  "infinitary-knowledge-axi",
  "infinitary-load-axi",
  "infinitary-panel-axi",
  "infinitary-secrets-axi",
  "infinitary-stops-axi",
  "infinitary-task-axi",
] as const;

// Ordinary-use reading used to drive LoadLine admission in Windows checks.
const ADMIT_READING: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 250,
  cpu: { logicalCpus: 10, idleFraction: 0.77 },
  memory: {
    totalBytes: 25_165_824 * 1024,
    freeBytes: 356_672 * 1024,
    purgeableBytes: 335_184 * 1024,
    fileBackedBytes: 6_852_624 * 1024,
  },
};

type PsResult = { status: number | null; stdout: string; stderr: string };

async function runPs(
  exe: string,
  command: string,
  env: NodeJS.ProcessEnv,
  cwd: string,
): Promise<PsResult> {
  // Async spawn keeps the Node event loop free to serve AxiChannel and CommandDoor
  // while the PowerShell child talks to them.
  const child = spawn(exe, ["-NoProfile", "-NonInteractive", "-Command", command], {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr?.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  const [code] = (await once(child, "close")) as [number | null];
  return { status: code, stdout, stderr };
}

/**
 * Run a native command inside PowerShell `-Command` while preserving its exact
 * non-zero exit code (e.g. 2 for `VALIDATION_ERROR`, 7 for payload exit):
 * PowerShell `-Command` otherwise maps any non-zero native exit code to 1
 * (`about_PowerShell_exe`, `about_Pwsh`).
 */
function runPsNative(
  exe: string,
  command: string,
  env: NodeJS.ProcessEnv,
  cwd: string,
): Promise<PsResult> {
  return runPs(
    exe,
    `${command}; $ok = $?; if ($null -eq $LASTEXITCODE) { if ($ok) { exit 0 } else { exit 1 } }; exit $LASTEXITCODE`,
    env,
    cwd,
  );
}

async function pollUntil<T>(
  read: () => Promise<T> | T,
  ok: (value: T) => boolean,
  timeoutMs: number,
  label: string,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T;
  for (;;) {
    last = await read();
    if (ok(last)) return last;
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for ${label}; last value: ${JSON.stringify(last)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

/**
 * INF-10198 finding 2, the captain's pick to build it: a task stops its own heavy run only
 * with `infinitary-load-axi cancel`, which on Windows ends the run's job, the bare command
 * lists the run's command and folder from its Windows process, and the wrapper says a signal
 * ended the run after its program started. Fails when the listing misses the run, the cancel
 * is refused, the run outlives it, or the wrapper ends without its ended line and then its
 * peak line.
 */
async function cancelOwnRun(
  ps: PowerShellTarget,
  payload: string,
  env: NodeJS.ProcessEnv,
  dir: string,
  line: LoadLine,
  children: ChildProcess[],
): Promise<{ listing: string; cancel: string; exitCode: number | null; ended: string }> {
  const child = spawn(
    ps.exe,
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `infinitary-load-axi run --processors 2 --memory-mib 1024 -- "${process.execPath}" "${payload}"; $ok = $?; if ($null -eq $LASTEXITCODE) { if ($ok) { exit 0 } else { exit 1 } }; exit $LASTEXITCODE`,
    ],
    { cwd: dir, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
  );
  children.push(child);
  let output = "";
  let errors = "";
  child.stdout?.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr?.on("data", (chunk) => {
    errors += chunk.toString();
  });
  const ended = once(child, "exit").then(([code]) => code as number | null);
  try {
    await pollUntil(
      () => output,
      (text) => /^\d+\s*$/.test(text),
      30_000,
      `${ps.name} cancelled run's payload pid (${errors})`,
    );
    const hold = line.snapshot().runs.find((run) => run.state === "running")?.id;
    if (!hold) throw new Error(`${ps.name} run to cancel was not admitted`);
    const listing = await runPsNative(ps.exe, "infinitary-load-axi", env, dir);
    if (
      listing.status !== 0 ||
      !listing.stdout.includes(`id: ${hold}`) ||
      !listing.stdout.includes(payload.split("\\").pop() ?? payload)
    )
      throw new Error(
        `${ps.name} bare listing expected the run ${hold} and its command: status=${listing.status} stdout=${listing.stdout} stderr=${listing.stderr}`,
      );
    const cancel = await runPsNative(ps.exe, `infinitary-load-axi cancel ${hold}`, env, dir);
    if (cancel.status !== 0 || !cancel.stdout.includes(`cancelled: ${hold}`))
      throw new Error(
        `${ps.name} cancel expected to stop ${hold}: status=${cancel.status} stdout=${cancel.stdout} stderr=${cancel.stderr}`,
      );
    const exitCode = await ended;
    const endedLine =
      "ended: signal TERM from outside the program ended this run after its program started";
    if (exitCode !== 143 || !errors.includes(endedLine))
      throw new Error(
        `${ps.name} cancelled run expected exit 143 and its ended line, got ${exitCode}: ${errors}`,
      );
    // INF-10486 part run-peak-line: the wrapper's last line names the run's peak memory
    // beside its 1024 MiB declaration, after the ended line. This check feeds the line
    // readings with no process table, which records no peak, so the line says so.
    const peakLine =
      "peak memory not measured: the run ended before the line's first reading of it (one every 2 seconds); 1024 MiB declared";
    await pollUntil(
      () => errors,
      (text) => {
        const after = text.slice(text.indexOf(endedLine) + endedLine.length).trim();
        return after === peakLine;
      },
      30_000,
      `${ps.name} cancelled run's peak line after its ended line (${errors})`,
    );
    if (line.snapshot().runs.length !== 0)
      throw new Error(
        `${ps.name} cancelled run still in the line: ${JSON.stringify(line.snapshot().runs)}`,
      );
    return { listing: listing.stdout, cancel: cancel.stdout, exitCode, ended: endedLine };
  } finally {
    child.stdin?.end("finish\n");
    await ended;
  }
}

/**
 * Shared Windows PowerShell 5.1 + PowerShell 7 verification for INF-9314 part 2:
 * runs every crew `.cmd` launcher by name via `PATHEXT`, checks quotes/spaces/JSON,
 * checks that `infinitary-axi` has no launcher and is refused at the local door
 * even with `INFINITARY_AXI_KEY` cleared, and verifies `infinitary-load-axi run`
 * claims its crew-shell Windows job and admits/releases its heavy run.
 */
export async function verifyPowerShellTaskCommands(options: {
  axiBinDir: string;
  bashPath: string;
  shells: readonly PowerShellTarget[];
}): Promise<PowerShellAxiReport> {
  const { axiBinDir, bashPath, shells } = options;
  if (shells.length === 0) throw new Error("Expected at least one PowerShell to check.");

  const dir = scratchDir("infinitary-windows-ps-");
  const dataDir = join(dir, "data");
  const line = new LoadLine({ stateFile: join(dir, "load.json") });
  line.observe(ADMIT_READING, null);
  const fresh = setInterval(() => line.observe(ADMIT_READING, null), 1_000);
  const shellGroups = new ShellGroups();
  const channel = await AxiChannel.open({
    spawner: forkChildProcess(await bundleAxiProcess()),
    binDir: axiBinDir,
    version: "9.9.9-test",
    keysDir: join(dir, "keys"),
    shellGroups,
    windowsBash: () => bashPath,
  });

  // Serve the real CommandDoor over pinned TLS on the local door so any
  // regression in CommandDoor's crew-refusal check fails this test.
  const commandDoor = openCommandDoor({
    dispatch: (async () => ({})) as CoreDispatch,
    events: { subscribe: () => () => {} },
    services: {
      taskCommands: channel,
      integrationInbox: {
        on: true,
        kept: false,
        door: {
          note: () => ({ event: "n1", recorded: true, listening: 0 }),
          receipts: () => ({ receipts: [], cursor: 0, more: false }),
          oldNameRan: () => {},
        },
      },
      shellGroups,
    },
  });
  if (!commandDoor) throw new Error("Expected openCommandDoor to return a CommandDoor.");
  const identity = createKeyIdentity("infinitary-windows-ps-door");
  let doorServer: ReturnType<typeof createHttpsServer> | undefined;
  let door: ReturnType<typeof openLocalDoor> | undefined;
  doorServer = createHttpsServer(
    { key: identity.key, cert: identity.cert, minVersion: "TLSv1.3" },
    (request, response) => {
      if (!door?.admits(request) || request.method !== "POST" || request.url !== "/command") {
        response.writeHead(403).end();
        return;
      }
      commandDoor.serve(request, response);
    },
  );
  await new Promise<void>((resolve) => doorServer?.listen(0, "127.0.0.1", resolve));
  const doorPort = (doorServer.address() as AddressInfo).port;
  door = openLocalDoor(join(dataDir, "local-door"), `127.0.0.1:${doorPort}`, identity.cert);

  const receivedCalls: Array<{ name: string; action: string; input: unknown; reason?: string }> =
    [];
  const receivedAskAhead: unknown[] = [];
  const receivedAppCalls: Array<{ tool: string; params: Record<string, unknown> }> = [];
  const grant = channel.grant("ps-task", {
    load: line.forTask("ps-task"),
    appTools: [
      {
        name: "note_progress",
        label: "note_progress",
        description: "Put one line on your task's own timeline.",
        parameters: {
          type: "object",
          properties: {
            text: { type: "string", description: "One line, sentence case, factual" },
            plan: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  label: { type: "string" },
                  short: { type: "string" },
                  state: { type: "string", enum: ["done", "current", "next", "skipped"] },
                },
                required: ["label", "short", "state"],
              },
            },
          },
          required: ["text"],
        } as never,
        run: async (params) => {
          receivedAppCalls.push({
            tool: "note_progress",
            params: params as Record<string, unknown>,
          });
          return { text: "Noted on your task's timeline." };
        },
      },
    ],
    stops: {
      list: () => ({ stops: [], keeps: [] }),
      add: () => ({ text: "added" }),
      drop: () => ({ dropped: "s1" }),
      keep: () => ({ text: "kept" }),
    },
    integrations: {
      list: async () => [],
      show: async () => ({ text: "none", refused: "refused" }),
      call: async (name, action, input, _signal, reason) => {
        receivedCalls.push({ name, action, input, reason });
        return { text: JSON.stringify({ name, action, input, reason }) };
      },
      ahead: async (rows) => {
        receivedAskAhead.push(rows);
        return { text: `asked:${Array.isArray(rows) ? rows.length : 0}` };
      },
    },
    secretsCatalog: { list: async () => [] },
    files: {
      computers: async () => ({ data: { computers: [] } }),
      list: async () => ({ data: { entries: [] } }),
      copy: async () => ({ text: "none", refused: "refused" }),
    },
    feedback: {
      diagnostics: async () => ({ text: "ok" }),
      similar: async () => ({ text: "none" }),
      draft: async () => ({ text: "drafted" }),
    },
  });
  const env = withTaskShell(hostEnv(), grant);
  const children: ChildProcess[] = [];
  const report: PowerShellAxiReport = { shells: [] };

  try {
    for (const ps of shells) {
      const verProbe = await runPs(ps.exe, "$PSVersionTable.PSVersion.ToString()", env, dir);
      if (verProbe.status !== 0) {
        throw new Error(`${ps.name} failed to start: ${verProbe.stderr || verProbe.stdout}`);
      }
      const psVersion = verProbe.stdout.trim();

      // 1. Every crew command resolves by bare name via PATHEXT and answers.
      const crewCommands: Record<string, string> = {};
      for (const cmd of CREW_COMMANDS) {
        const ver = await runPsNative(ps.exe, `${cmd} -v`, env, dir);
        if (ver.status !== 0 || ver.stdout.trim() !== "9.9.9-test") {
          throw new Error(
            `${ps.name} ${cmd} -v failed (status=${ver.status}): stdout=${ver.stdout} stderr=${ver.stderr}`,
          );
        }
        crewCommands[cmd] = ver.stdout.trim();
      }
      const stops = await runPsNative(ps.exe, "infinitary-stops-axi", env, dir);
      if (stops.status !== 0) {
        throw new Error(
          `${ps.name} infinitary-stops-axi failed (status=${stops.status}): ${stops.stdout} ${stops.stderr}`,
        );
      }

      // 1b. Bridged app-tool command reaches BoundTool.run with identical parameters under PowerShell:
      // inline flags (without bare `"` in plain strings, which PowerShell 5.1 legacy `.cmd` passing drops)
      // and `--text-file` for arbitrary quotes.
      receivedAppCalls.length = 0;
      const appCall = await runPsNative(
        ps.exe,
        `infinitary-task-axi progress --text 'Checked single quotes & plan' --plan '[{"label":"Build bridge","short":"Bridge","state":"done"}]'`,
        env,
        dir,
      );
      if (
        appCall.status !== 0 ||
        receivedAppCalls.length !== 1 ||
        JSON.stringify(receivedAppCalls[0]) !==
          JSON.stringify({
            tool: "note_progress",
            params: {
              text: "Checked single quotes & plan",
              plan: [{ label: "Build bridge", short: "Bridge", state: "done" }],
            },
          })
      ) {
        throw new Error(
          `${ps.name} infinitary-task-axi progress failed (status=${appCall.status}): calls=${JSON.stringify(receivedAppCalls)} stdout=${appCall.stdout} stderr=${appCall.stderr}`,
        );
      }
      receivedAppCalls.length = 0;
      const noteFile = join(dir, `note-${ps.name}.txt`);
      writeFileSync(noteFile, 'Checked "quotes" & plan');
      const appFileCall = await runPsNative(
        ps.exe,
        `infinitary-task-axi progress --text-file '${noteFile}'`,
        env,
        dir,
      );
      if (
        appFileCall.status !== 0 ||
        receivedAppCalls.length !== 1 ||
        JSON.stringify(receivedAppCalls[0]) !==
          JSON.stringify({
            tool: "note_progress",
            params: { text: 'Checked "quotes" & plan' },
          })
      ) {
        throw new Error(
          `${ps.name} infinitary-task-axi progress --text-file failed (status=${appFileCall.status}): calls=${JSON.stringify(receivedAppCalls)} stdout=${appFileCall.stdout} stderr=${appFileCall.stderr}`,
        );
      }

      // 2. infinitary-axi has no Windows launcher in PowerShell (Get-Command still
      // lists the extensionless POSIX script in PATH as Application, so check that
      // no PATHEXT launcher resolves and no .cmd file ships), and running the POSIX
      // script directly via Git Bash with INFINITARY_AXI_KEY cleared is refused by
      // the local door.
      if (
        existsSync(join(axiBinDir, "infinitary-axi.cmd")) ||
        existsSync(join(axiBinDir, "infinitary-inbox-axi.cmd"))
      ) {
        throw new Error(`${ps.name} unexpected captain .cmd launcher present in ${axiBinDir}`);
      }
      const capCmd = await runPs(
        ps.exe,
        "Get-Command infinitary-axi -All -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in '.cmd','.bat','.exe','.ps1','.com' }",
        env,
        dir,
      );
      if (capCmd.stdout.trim() !== "") {
        throw new Error(
          `${ps.name} unexpectedly resolved a Windows launcher for infinitary-axi: ${capCmd.stdout}`,
        );
      }
      const posixCaptain = join(axiBinDir, "infinitary-axi").replace(/\\/g, "/");
      const doorAttempt = await runPsNative(
        ps.exe,
        `$env:INFINITARY_AXI_KEY=''; $env:INFINITARY_DATA='${dataDir}'; & '${bashPath}' '${posixCaptain}'`,
        env,
        dir,
      );
      if (
        doorAttempt.status !== 1 ||
        !doorAttempt.stdout.includes("code: REFUSED") ||
        !doorAttempt.stdout.includes(CREW_REFUSED)
      ) {
        throw new Error(
          `${ps.name} expected local door crew refusal (status=${doorAttempt.status}): stdout=${doorAttempt.stdout} stderr=${doorAttempt.stderr}`,
        );
      }

      // 3. Arguments with quotes, spaces, and JSON arrive verbatim, including
      // single quotes in --reason and the full ask-ahead JSON array.
      receivedCalls.length = 0;
      const expectedReason = "read Alice's latest inbox items";
      const callRes = await runPsNative(
        ps.exe,
        `infinitary-integrations-axi call gmail list '{"max":5,"q":"from:alice \\"urgent\\" & plan","tags":["a b","c"]}' --reason 'read Alice''s latest inbox items'`,
        env,
        dir,
      );
      const [jsonCall] = receivedCalls;
      if (callRes.status !== 0 || receivedCalls.length !== 1 || !jsonCall) {
        throw new Error(
          `${ps.name} integrations call failed (status=${callRes.status}): stdout=${callRes.stdout} stderr=${callRes.stderr}`,
        );
      }
      const expectedInput = { max: 5, q: 'from:alice "urgent" & plan', tags: ["a b", "c"] };
      if (
        jsonCall.name !== "gmail" ||
        jsonCall.action !== "list" ||
        jsonCall.reason !== expectedReason ||
        JSON.stringify(jsonCall.input) !== JSON.stringify(expectedInput)
      ) {
        throw new Error(`${ps.name} received mismatched JSON call: ${JSON.stringify(jsonCall)}`);
      }

      receivedAskAhead.length = 0;
      const expectedAskAhead = [
        { name: "gmail", action: "list", input: { max: 5 }, reason: "check mail" },
      ];
      const askRes = await runPsNative(
        ps.exe,
        `infinitary-integrations-axi ask-ahead '[{"name":"gmail","action":"list","input":{"max":5},"reason":"check mail"}]'`,
        env,
        dir,
      );
      if (
        askRes.status !== 0 ||
        receivedAskAhead.length !== 1 ||
        JSON.stringify(receivedAskAhead[0]) !== JSON.stringify(expectedAskAhead)
      ) {
        throw new Error(
          `${ps.name} ask-ahead mismatch (status=${askRes.status}): received=${JSON.stringify(receivedAskAhead)} stdout=${askRes.stdout} stderr=${askRes.stderr}`,
        );
      }

      const badJson = await runPsNative(
        ps.exe,
        `infinitary-integrations-axi call gmail list '{bad' --reason 'test'`,
        env,
        dir,
      );
      if (badJson.status !== 2) {
        throw new Error(`${ps.name} malformed JSON expected exit 2, got ${badJson.status}`);
      }

      // Chained cmd.exe metacharacter left outside cmd's quote pairing is refused
      // with exit 2 and never runs the chained command (F2 option b). A space after
      // `:` makes PowerShell wrap the JSON in outer quotes, so the opening quote of
      // the value is quote #4 (even) and `&` sits outside cmd.exe's quotes. Use a
      // plain relative filename in cwd so cmd.exe could create it under exit /b.
      const chainMarkerName = `chained-${ps.name.replace(/\W+/g, "")}.txt`;
      const chainMarker = join(dir, chainMarkerName);
      const chained = await runPsNative(
        ps.exe,
        `infinitary-integrations-axi call gmail list '{"q": "a & echo x > ${chainMarkerName} & b"}' --reason 'test'`,
        env,
        dir,
      );
      if (chained.status !== 2 || existsSync(chainMarker)) {
        throw new Error(
          `${ps.name} chained metacharacter expected exit 2 and no side effect (status=${chained.status}, marker=${existsSync(chainMarker)}): stdout=${chained.stdout} stderr=${chained.stderr}`,
        );
      }

      // 4. Heavy run via infinitary-load-axi lands in its claimed crew-shell
      // Windows job and its nested load job, then releases cleanly on exit.
      const payload = join(dir, `payload-${ps.name.replace(/\W+/g, "")}.js`);
      writeFileSync(
        payload,
        `process.stdout.write(String(process.pid)+'\\n');process.stdin.resume();process.stdin.on('data',d=>{if(String(d).includes('finish'))process.exit(7)});`,
      );
      const child = spawn(
        ps.exe,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `infinitary-load-axi run --processors 2 --memory-mib 1024 -- "${process.execPath}" "${payload}"; $ok = $?; if ($null -eq $LASTEXITCODE) { if ($ok) { exit 0 } else { exit 1 } }; exit $LASTEXITCODE`,
        ],
        { cwd: dir, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
      );
      children.push(child);
      let output = "";
      let errors = "";
      child.stdout?.on("data", (chunk) => {
        output += chunk.toString();
      });
      child.stderr?.on("data", (chunk) => {
        errors += chunk.toString();
      });
      const ended = once(child, "exit").then(([code]) => code as number | null);
      try {
        await pollUntil(
          () => output,
          (text) => /^\d+\s*$/.test(text),
          30_000,
          `${ps.name} payload pid (${errors})`,
        );
        const pid = Number(output.trim());
        const runs = line.snapshot().runs;
        if (!runs.some((run) => run.taskId === "ps-task" && run.state === "running")) {
          throw new Error(`${ps.name} heavy run not admitted in LoadLine: ${JSON.stringify(runs)}`);
        }
        const rows = (await readProcesses()) ?? [];
        const row = rows.find((candidate) => candidate.pid === pid);
        const loadGroup = row?.group ?? 0;
        if (loadGroup <= 0) {
          throw new Error(`${ps.name} payload has no Windows job group: ${JSON.stringify(row)}`);
        }
        // Verify the payload sits inside a Windows job claimed by infinitary-crew-shell
        // in ShellGroups (nested under the load wrapper's smaller job; INF-9363).
        const members = windowsJobs.members();
        const crewShellJobs = [...(members?.entries() ?? [])]
          .filter(
            ([jobLeader, pids]) =>
              pids.includes(pid) && shellGroups.of(jobLeader)?.owner === "ps-task",
          )
          .map(([jobLeader]) => jobLeader);
        if (crewShellJobs.length === 0) {
          const byPid = new Map(rows.map((r) => [r.pid, r]));
          const chain: string[] = [];
          let cur: number | undefined = pid;
          const seen = new Set<number>();
          while (cur && !seen.has(cur)) {
            seen.add(cur);
            const r = byPid.get(cur);
            chain.push(r ? `${r.pid}(parent=${r.parent},group=${r.group})` : `${cur}(missing)`);
            cur = r?.parent || undefined;
          }
          throw new Error(
            `${ps.name} payload ${pid} is not inside any claimed crew-shell job (self=${process.pid}, chain=${chain.join("->")}, members=${JSON.stringify([...(members?.entries() ?? [])])})`,
          );
        }
        child.stdin?.end("finish\n");
        const exitCode = await ended;
        if (exitCode !== 7) {
          throw new Error(`${ps.name} heavy run expected exit 7, got ${exitCode} (${errors})`);
        }
        await pollUntil(
          () => line.snapshot().runs.length,
          (count) => count === 0,
          30_000,
          `${ps.name} load release`,
        );
        const cancelledRun = await cancelOwnRun(ps, payload, env, dir, line, children);
        report.shells.push({
          name: ps.name,
          version: psVersion,
          crewCommands,
          stopsStatus: stops.status,
          captainGetCommand: capCmd.stdout.trim(),
          captainDoorStatus: doorAttempt.status,
          captainDoorStdout: doorAttempt.stdout.trim(),
          jsonCall,
          askAheadRows: receivedAskAhead[0],
          malformedJsonStatus: badJson.status,
          chainedMetaStatus: chained.status,
          heavyRun: { pid, exitCode, loadGroup, crewShellJobs },
          cancelledRun,
        });
      } finally {
        child.stdin?.end("finish\n");
        await ended;
      }
    }
    return report;
  } finally {
    clearInterval(fresh);
    for (const child of children) child.kill();
    commandDoor.close();
    door?.close();
    doorServer?.close();
    channel.close();
    line.dispose();
  }
}
