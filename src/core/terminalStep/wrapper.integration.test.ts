import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { posixWrapper, powershellQuote, powershellWrapper, type WrapperWords } from "./wrapper";

// The #399 plan's two rules for a step that runs in the captain's terminal
// (docs/required-actions.md, "A step that runs in your terminal"): what the
// terminal shows before Return is byte for byte what runs, and nothing runs
// without Return. Each case runs the shipped wrapper under the real /bin/sh,
// with a stand-in for the person's login shell that records the one
// argument it was asked to run.

const WORDS: WrapperWords = {
  from: "From your step: Rebuild this Mac's system",
  folderMissing: "The folder is not there. Nothing ran.",
  folderVersion: "The folder is at another version. Nothing ran. It is at:",
  folderEdits: "The folder has uncommitted edits. Nothing ran.",
  command: "The command, exactly as it will run:",
  press: "Press Return to run it, or close this window to cancel.",
  notRun: "Nothing ran.",
  exited: "Done. Exit status:",
  close: "Press Return to close this window.",
};

function stepFolder() {
  const root = scratchDir("infinitary-terminal-step-");
  const recorder = join(root, "login-shell");
  // The stand-in login shell: it is called as `<shell> -l -c <command>` and keeps the command.
  writeFileSync(recorder, `#!/bin/sh\nprintf '%s' "$3" > "$RECORD"\nexit 7\n`, { mode: 0o700 });
  return { root, recorder, record: join(root, "ran") };
}

function run(
  command: string,
  input: string,
  extra: { folder?: string; version?: string } = {},
): { shown: string; ran: string | undefined; status: string; stdout: string } {
  const { root, recorder, record } = stepFolder();
  const wrapper = join(root, "step.command");
  writeFileSync(wrapper, posixWrapper({ dir: root, command, words: WORDS, ...extra }), {
    mode: 0o700,
  });
  const result = spawnSync("/bin/sh", [wrapper], {
    input,
    env: hostEnv({ SHELL: recorder, RECORD: record }),
    encoding: "utf8",
  });
  const stdout = result.stdout;
  const lead = `\n${WORDS.command}\n\n`;
  const start = stdout.indexOf(lead);
  const end = stdout.lastIndexOf(`\n\n${WORDS.press} `);
  return {
    shown: start >= 0 && end >= 0 ? stdout.slice(start + lead.length, end) : "",
    ran: existsSync(record) ? readFileSync(record, "utf8") : undefined,
    status: readFileSync(join(root, "status"), "utf8"),
    stdout,
  };
}

/** mulberry32: a fixed seed gives the same commands on every run. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Pieces real administrator commands hold, and the ones shell quoting gets wrong.
const PIECES = [
  "sudo darwin-rebuild switch --flake .#my-mac",
  "sudo nix store delete /nix/store/abc-def",
  "echo",
  " ",
  "  ",
  "\t",
  "\n",
  "'",
  "'\\''",
  '"',
  "`",
  "$",
  "$HOME",
  "$(id -u)",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell's own expansion, as a command holds it
  "${PATH}",
  "\\",
  "\\n",
  "%s",
  "%%",
  "-n",
  "--",
  ";",
  "&&",
  "||",
  "|",
  "&",
  "*",
  "?",
  "[a-z]",
  "~",
  "#",
  "!",
  "<<EOF",
  "EOF",
  ">",
  "é",
  "中文",
  "🙂",
  "Ω≈ç√",
  "x",
  "infinitary_step",
  "exit 0",
];

function command(next: () => number): string {
  const parts = 1 + Math.floor(next() * 12);
  let text = "";
  for (let index = 0; index < parts; index++) text += PIECES[Math.floor(next() * PIECES.length)];
  return text.trim() === "" ? `x${text}` : text;
}

const SEED = 399;
const CASES = 120;

describe.skipIf(process.platform === "win32")("a terminal step's wrapper", () => {
  it("shows the command byte for byte and runs exactly what it showed, only after Return", {
    timeout: 60_000,
  }, () => {
    const next = random(SEED);
    for (let index = 0; index < CASES; index++) {
      const text = command(next);
      const returned = run(text, "\n");
      expect(returned.shown, `case ${index}: ${JSON.stringify(text)}`).toBe(text);
      expect(returned.ran, `case ${index}: ${JSON.stringify(text)}`).toBe(text);
      expect(returned.status).toBe("ran 7\n");
      const closed = run(text, "");
      expect(closed.ran, `case ${index}: ${JSON.stringify(text)}`).toBeUndefined();
      expect(closed.status).toBe("not-run closed\n");
    }
  });

  it("runs nothing when anything but Return is typed first", () => {
    const declined = run("echo hi", "y\n");
    expect(declined.ran).toBeUndefined();
    expect(declined.status).toBe("not-run declined\n");
    expect(declined.stdout).toContain(WORDS.notRun);
  });

  it("refuses a folder off its version or with uncommitted edits before asking for Return", () => {
    const repo = scratchDir("infinitary-terminal-step-repo-");
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", repo, ...args], {
        env: hostEnv({
          GIT_AUTHOR_NAME: "Step",
          GIT_AUTHOR_EMAIL: "step@example.com",
          GIT_COMMITTER_NAME: "Step",
          GIT_COMMITTER_EMAIL: "step@example.com",
        }),
        encoding: "utf8",
      }).trim();
    git("init", "-q");
    writeFileSync(join(repo, "flake.nix"), "{ }\n");
    git("add", "flake.nix");
    git("commit", "-q", "-m", "first");
    const first = git("rev-parse", "HEAD");
    writeFileSync(join(repo, "flake.nix"), "{ inputs = { }; }\n");
    git("commit", "-q", "-am", "second");
    const second = git("rev-parse", "HEAD");

    const atVersion = run("echo ok", "\n", { folder: repo, version: second });
    expect(atVersion.ran).toBe("echo ok");

    const offVersion = run("echo ok", "\n", { folder: repo, version: first });
    expect(offVersion.ran).toBeUndefined();
    expect(offVersion.status).toBe(`not-run folder-version ${second}\n`);
    expect(offVersion.stdout).not.toContain(WORDS.press);

    writeFileSync(join(repo, "flake.nix"), "{ inputs = { evil = 1; }; }\n");
    const edited = run("echo ok", "\n", { folder: repo, version: second });
    expect(edited.ran).toBeUndefined();
    expect(edited.status).toBe("not-run folder-edits\n");
    expect(edited.stdout).not.toContain(WORDS.press);

    const missing = run("echo ok", "\n", { folder: join(repo, "gone") });
    expect(missing.ran).toBeUndefined();
    expect(missing.status).toBe("not-run folder-missing\n");
  });

  it("keeps the command's own exit status and output for the step's thread", () => {
    const { root } = stepFolder();
    const wrapper = join(root, "step.command");
    writeFileSync(
      wrapper,
      posixWrapper({ dir: root, command: "echo first; echo second >&2; exit 3", words: WORDS }),
      { mode: 0o700 },
    );
    spawnSync("/bin/sh", [wrapper], {
      input: "\n",
      env: hostEnv({ SHELL: "/bin/sh" }),
      encoding: "utf8",
    });
    expect(readFileSync(join(root, "status"), "utf8")).toBe("ran 3\n");
    expect(readFileSync(join(root, "output"), "utf8")).toBe("first\nsecond\n");
  });
});

// Review finding F1: Windows PowerShell 5.1 reads a script with no byte-order
// mark in the system's code page and keeps Tee-Object's file as UTF-16, so
// words outside ASCII showed and ran as other text. Each case runs the
// shipped PowerShell wrapper under the real powershell.exe; its command
// prints its own text, so what ran comes back as what it printed.
const WINDOWS_PIECES = [
  "Привет, мир",
  "Tiếng Việt có dấu",
  "中文字符",
  "日本語のテキスト",
  "한국어",
  "‘curly’",
  "“double”",
  "'",
  "$HOME",
  "$(1+1)",
  "`n",
  "%PATH%",
  "é",
  "🙂",
  " ",
  "x",
];

function windowsText(next: () => number): string {
  const parts = 1 + Math.floor(next() * 6);
  let text = "";
  for (let index = 0; index < parts; index++)
    text += WINDOWS_PIECES[Math.floor(next() * WINDOWS_PIECES.length)];
  return text.trim() === "" ? `x${text}` : text;
}

const WINDOWS_CASES = 12;

describe.runIf(process.platform === "win32")("a terminal step's PowerShell wrapper", () => {
  it("shows the command as it is and runs exactly what it showed, after Return", {
    timeout: 240_000,
  }, () => {
    const next = random(SEED);
    for (let index = 0; index < WINDOWS_CASES; index++) {
      const text = windowsText(next);
      const command = `Write-Output ${powershellQuote(text)}`;
      const root = scratchDir("infinitary-terminal-step-");
      const wrapper = join(root, "step.ps1");
      writeFileSync(wrapper, powershellWrapper({ dir: root, command, words: WORDS }));
      const result = spawnSync(
        "powershell.exe",
        ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", wrapper],
        { input: "\r\n", env: hostEnv(), encoding: "utf8" },
      );
      const stdout = result.stdout.replaceAll("\r\n", "\n");
      const lead = `\n${WORDS.command}\n\n`;
      const start = stdout.indexOf(lead);
      const end = stdout.lastIndexOf(`\n\n${WORDS.press} `);
      const label = `case ${index}: ${JSON.stringify(text)}\n${stdout}\n${result.stderr}`;
      expect(start >= 0 && end >= 0 ? stdout.slice(start + lead.length, end) : "", label).toBe(
        command,
      );
      expect(readFileSync(join(root, "status"), "utf8"), label).toBe("ran 0\n");
      expect(readFileSync(join(root, "output"), "utf8"), label).toBe(`${text}\n`);
    }
  });
});
