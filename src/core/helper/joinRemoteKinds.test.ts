import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { OWN_IDENTITY } from "@shared/codeNames";
import { buildPairingLink } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { JoinedHome } from "../devices/joinedHome";
import { runCli } from "./cli";

/**
 * The approved remote allow list closes each kind "in both directions"
 * (docs/managed-policy.md, "Remote access by kind"): this computer's own
 * `work join` reads the kind from the link's address and refuses a link whose
 * kind the organization leaves out, before it dials, naming what it allows.
 */
async function joinUnder(kinds: readonly string[], at: string) {
  const policyDir = scratchDir("infinitary-join-kinds-policy-");
  writeFileSync(
    join(policyDir, "managed-policy.json"),
    JSON.stringify({ allowRemoteAccess: kinds }),
  );
  const dataDir = join(scratchDir("infinitary-join-kinds-"), "work");
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const link = buildPairingLink({ kind: "mac", at, key: "k".repeat(43), code: "c".repeat(43) });
  const stdout = new PassThrough();
  let said = "";
  stdout.on("data", (chunk) => {
    said += String(chunk);
  });
  const code = await runCli(["join", link], {
    version: "0.8.2",
    place: {
      packaged: false,
      flavor: "dev",
      spelling: OWN_IDENTITY,
      dataDir,
      folderSpelling: OWN_IDENTITY,
      move: null,
      retired: false,
    },
    launcher: { executable: "/Applications/Infinitary.app/Contents/MacOS/Infinitary", args: [] },
    serviceManager: { launchctl: async () => ({ ok: true, output: "" }) },
    backgroundEnv: {},
    env: { INFINITARY_MANAGED_POLICY_DIR: policyDir },
    stdin: new PassThrough(),
    stdout,
    stopSignal: () => new Promise(() => {}),
  });
  return { code, said, joined: new JoinedHome(dataDir, () => {}).read() };
}

it("refuses a link to another computer's first mate while only other users here are allowed", async () => {
  // An address no computer holds: the link names another computer.
  const { code, said, joined } = await joinUnder(["this-computer-users"], "192.0.2.10:7777");
  expect(code).toBe(1);
  expect(said).toContain(
    m.settingsPolicyListAllowedOnly({ items: m.settingsPolicyRemoteKindUsers() }),
  );
  expect(joined).toBeNull();
});

it("refuses a link for another user here while only work on other computers is allowed", async () => {
  const { code, said, joined } = await joinUnder(["work-computers"], "127.0.0.1:7777");
  expect(code).toBe(1);
  expect(said).toContain(
    m.settingsPolicyListAllowedOnly({ items: m.settingsPolicyRemoteKindWork() }),
  );
  expect(joined).toBeNull();
});
