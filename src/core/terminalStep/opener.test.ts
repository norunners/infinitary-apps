import { describe, expect, it } from "vitest";
import { openCommand, terminalEnv } from "./opener";

// The #399 plan's openers (docs/required-actions.md, "Opening it"): each
// system's own file opener or terminal, or none, so the card keeps Copy.

const FILE = "/tmp/infinitary-step-abc/step.command";
const found =
  (...programs: string[]) =>
  (name: string) =>
    programs.includes(name) ? `/usr/bin/${name}` : undefined;

describe("the terminal a step opens in", () => {
  it("hands a Mac's .command file to the system opener", () => {
    expect(openCommand(FILE, "darwin", {}, found())).toEqual({
      program: "/usr/bin/open",
      args: [FILE],
    });
  });

  it("starts Linux's own $TERMINAL first, then the first terminal it finds", () => {
    expect(
      openCommand(FILE, "linux", { DISPLAY: ":0", TERMINAL: "foot" }, found("foot", "xterm")),
    ).toEqual({
      program: "/usr/bin/foot",
      args: ["-e", "/bin/sh", FILE],
    });
    expect(
      openCommand(
        FILE,
        "linux",
        { WAYLAND_DISPLAY: "wayland-0" },
        found("gnome-terminal", "xterm"),
      ),
    ).toEqual({
      program: "/usr/bin/gnome-terminal",
      args: ["--", "/bin/sh", FILE],
    });
  });

  it("finds no terminal on Linux without a display, or with none installed", () => {
    expect(openCommand(FILE, "linux", {}, found("xterm"))).toBeUndefined();
    expect(openCommand(FILE, "linux", { DISPLAY: ":0" }, found())).toBeUndefined();
  });

  it("opens PowerShell in Windows Terminal, or in a console of its own", () => {
    const script = "C:\\Users\\sam\\AppData\\Local\\Temp\\infinitary-step-abc\\step.ps1";
    const powershell = ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script];
    expect(openCommand(script, "win32", {}, found("wt.exe", "powershell.exe"))).toEqual({
      program: "/usr/bin/wt.exe",
      args: ["-w", "new", "powershell.exe", ...powershell],
    });
    expect(openCommand(script, "win32", {}, found("powershell.exe"))).toEqual({
      program: "/usr/bin/powershell.exe",
      args: powershell,
    });
    expect(openCommand(script, "win32", {}, found())).toBeUndefined();
  });

  // Review findings F2 and F10: in work mode the app's own Xvfb is DISPLAY,
  // and a terminal opened there would wait where nobody sees it; the person's
  // own display, which the work mode replaced, is where it opens.
  const WORK = {
    DISPLAY: ":99",
    XAUTHORITY: "/home/sam/.local/share/infinitary/xauth",
    PATH: "/usr/bin",
  };

  it("opens on the person's display the work mode replaced, never on its own", () => {
    const env = terminalEnv(WORK, {
      display: ":99",
      session: { DISPLAY: ":0", XAUTHORITY: "/run/user/1000/gdm/Xauthority" },
    });
    expect(env).toEqual({
      DISPLAY: ":0",
      XAUTHORITY: "/run/user/1000/gdm/Xauthority",
      PATH: "/usr/bin",
    });
    expect(openCommand(FILE, "linux", env, found("xterm"))).toEqual({
      program: "/usr/bin/xterm",
      args: ["-e", "/bin/sh", FILE],
    });
  });

  it("finds no terminal in work mode started with no display of the person's", () => {
    const env = terminalEnv(WORK, { display: ":99", session: {} });
    expect(env).toEqual({ PATH: "/usr/bin" });
    expect(openCommand(FILE, "linux", env, found("xterm"))).toBeUndefined();
  });

  it("keeps a display the work mode did not draw", () => {
    const session = { DISPLAY: ":0", XAUTHORITY: "/home/sam/.Xauthority" };
    expect(terminalEnv(session, { display: ":99", session: {} })).toBe(session);
    expect(terminalEnv(session, undefined)).toBe(session);
  });
});
