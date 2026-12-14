import { win32 } from "node:path";
import { describe, expect, it } from "vitest";
import { findProgram } from "./program";

/**
 * docs/integrations.md, "MCP servers": on Windows an MCP server's program
 * is found as Windows finds one - a path as written, a bare name in PATH
 * with each PATHEXT ending - and a file Windows would open with an app
 * rather than start is refused (outside report #1171: `node` was not found
 * by name, and a script with no #! line opened the app chooser).
 *
 * The files below stand in for a hosted Windows runner's disk: its Node
 * folder holds what that folder listed there, each file starting as it
 * started there, and PATHEXT is the one its PowerShell read, which keeps
 * Windows' own .JS ending.
 */

const NODE = "C:\\hostedtoolcache\\windows\\node\\24.23.0\\x64";
const NPM_CMD = ":: Created by npm, please don't edit manually.\r\n@ECHO OFF\r\n";
const FILES = new Map(
  Object.entries({
    [`${NODE}\\node.exe`]: "MZx\x00\x01\x00",
    [`${NODE}\\npx`]: "#!/usr/bin/env bash\n",
    [`${NODE}\\npx.cmd`]: NPM_CMD,
    [`${NODE}\\npx.ps1`]: "#!/usr/bin/env pwsh\n",
    [`${NODE}\\npm`]: "#!/usr/bin/env bash\n",
    [`${NODE}\\npm.cmd`]: NPM_CMD,
    [`${NODE}\\nodevars.bat`]: "@echo off\r\n",
    [`${NODE}\\corepack`]: "#!/bin/sh\r\n",
    [`${NODE}\\corepack.cmd`]: "@SETLOCAL\r\n",
    "C:\\Windows\\System32\\cmd.exe": "MZx\x00\x01\x00",
    "C:\\Users\\sam\\mcp\\notes\\server.js": 'import { Server } from "./server-core.js";\n',
    "C:\\Users\\sam\\mcp\\notes\\cli.js": "#!/usr/bin/env node\nimport './server.js';\n",
    "C:\\Users\\sam\\mcp\\notes\\server.cmd": '@"%~dp0node.exe" "%~dp0server.js" %*\r\n',
    "C:\\Users\\sam\\mcp\\notes\\empty-line.js": "#!\nimport './server.js';\n",
    "C:\\tools\\notes-server.cmd": '@node "C:\\Users\\sam\\mcp\\notes\\server.js" %*\r\n',
    "C:\\tools\\notes.py": "import sys\n",
  }).map(([path, start]) => [path.toLowerCase(), start]),
);

const PATHEXT = ".COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC;.CPL";
const look = (env: NodeJS.ProcessEnv = { PATH: `${NODE};C:\\Windows\\System32`, PATHEXT }) => ({
  cwd: "C:\\Users\\sam",
  env,
  platform: "win32",
  // Windows reads a path in any case.
  head: (path: string) => FILES.get(win32.normalize(path).toLowerCase()),
});

describe("an MCP server's program on Windows", () => {
  it.each([
    ["node", `${NODE}\\node.exe`],
    ["node.exe", `${NODE}\\node.exe`],
    // npm's shell script beside it has the bare name, but cross-spawn runs npx.cmd.
    ["npx", `${NODE}\\npx.cmd`],
    ["npm", `${NODE}\\npm.cmd`],
    ["corepack", `${NODE}\\corepack.cmd`],
    [`${NODE}\\node.exe`, `${NODE}\\node.exe`],
    [`${NODE.replaceAll("\\", "/")}/node.exe`, `${NODE}\\node.exe`],
    [`${NODE}\\node`, `${NODE}\\node.exe`],
    ["mcp\\notes\\server.cmd", "C:\\Users\\sam\\mcp\\notes\\server.cmd"],
    ["mcp/notes/cli.js", "C:\\Users\\sam\\mcp\\notes\\cli.js"],
    ["C:\\tools\\notes-server", "C:\\tools\\notes-server.cmd"],
  ])("starts %s as %s", (command, file) => {
    expect(findProgram(command, look())).toEqual({ found: file });
  });

  it("finds a name through PATH and PATHEXT written in any case, or Windows' own endings with no PATHEXT", () => {
    expect(findProgram("node", look({ Path: `"${NODE}"` }))).toEqual({
      found: `${NODE}\\node.exe`,
    });
    expect(
      findProgram("npx", look({ PATH: `relative\\bin;${NODE}`, pathext: ".EXE;.CMD" })),
    ).toEqual({ found: `${NODE}\\npx.cmd` });
  });

  it.each([
    ["C:\\Users\\sam\\mcp\\notes\\server.js", "C:\\Users\\sam\\mcp\\notes\\server.js"],
    ["C:/Users/sam/mcp/notes/server.js", "C:\\Users\\sam\\mcp\\notes\\server.js"],
    ["mcp\\notes\\empty-line.js", "C:\\Users\\sam\\mcp\\notes\\empty-line.js"],
    ["C:\\tools\\notes.py", "C:\\tools\\notes.py"],
  ])("refuses %s, which Windows would open with an app", (command, file) => {
    expect(findProgram(command, look())).toEqual({ opensWithApp: file });
  });

  it("refuses a name whose only file in PATH Windows would open with an app", () => {
    const path = look({ PATH: `${NODE};C:\\tools;C:\\Users\\sam\\mcp\\notes`, PATHEXT });
    expect(findProgram("notes.py", path)).toEqual({ opensWithApp: "C:\\tools\\notes.py" });
    // PATHEXT names .JS, yet a .js file with no interpreter on its #! line opens with an app.
    expect(findProgram("empty-line", path)).toEqual({
      opensWithApp: "C:\\Users\\sam\\mcp\\notes\\empty-line.js",
    });
  });

  it.each(["notes-server", "C:\\Users\\sam\\mcp\\notes\\missing.exe", "mcp\\notes\\missing"])(
    "finds nothing for %s",
    (command) => {
      expect(findProgram(command, look())).toEqual({ missing: true });
    },
  );
});
