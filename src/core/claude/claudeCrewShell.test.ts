import { describe, expect, it } from "vitest";
import { withCrewShell } from "./claudeCrewShell";

// #363 (INF-10275): NixOS keeps bash in its system profile and on the
// person's search path, never in /bin, /usr/bin, /usr/local/bin or
// /opt/homebrew/bin, so a Claude crewmate with no SHELL got no crew shell.
const shell = { path: ["/app/axi-bin"] };
const prefix = "/app/axi-bin/infinitary-crew-shell";

describe("withCrewShell on a computer with no shell in the system's folders", () => {
  it("names NixOS's system-profile bash when SHELL is unset", () => {
    const present = new Set([prefix, "/run/current-system/sw/bin/bash"]);
    const env = withCrewShell({ PATH: "/usr/bin" }, shell, (path) => present.has(path));
    expect(env.CLAUDE_CODE_SHELL).toBe("/run/current-system/sw/bin/bash");
    expect(env.CLAUDE_CODE_SHELL_PREFIX).toBe(prefix);
  });

  it("names the bash on the search path when no folder it knows holds one", () => {
    const present = new Set([prefix, "/home/me/.nix-profile/bin/bash"]);
    const env = withCrewShell({ PATH: "relative/bin:/home/me/.nix-profile/bin" }, shell, (path) =>
      present.has(path),
    );
    expect(env.CLAUDE_CODE_SHELL).toBe("/home/me/.nix-profile/bin/bash");
  });

  it("keeps the system's own zsh or bash ahead of one on the search path", () => {
    const present = new Set([prefix, "/bin/bash", "/opt/tools/bin/zsh"]);
    const env = withCrewShell({ PATH: "/opt/tools/bin" }, shell, (path) => present.has(path));
    expect(env.CLAUDE_CODE_SHELL).toBe("/bin/bash");
  });
});
