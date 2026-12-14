import type { DeviceSignIns } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import { computerForgeRowView, deviceForgeRows } from "./DeviceForgeRows";

/**
 * Settings -> Integrations, for each computer that
 * runs work (design skill components/devices/SignInOnAMac, "GitHub on
 * another device"): a row per computer and host, its words, and the code to
 * read in the aside under it.
 */

const GITHUB = { host: "github.com", name: "GitHub" };

function computer(over: Partial<DeviceSignIns> & Pick<DeviceSignIns, "deviceId">): DeviceSignIns {
  return {
    name: "Mac mini",
    onThisMac: false,
    reach: "in-reach",
    signIns: { providers: [], accounts: [], quota: null, forges: { signIns: [], hosts: [GITHUB] } },
    ...over,
  };
}

describe("a computer's own GitHub row", () => {
  // The computer's name heads its group, so the row says only what the sign-in does.
  it("reads 'GitHub · login' over what it does, in its health's tone", () => {
    const signedIn = (state: "ok" | "needs_reauth" | "unavailable") =>
      deviceForgeRows([
        computer({
          deviceId: "builder",
          name: "This Mac",
          user: "builder",
          onThisMac: true,
          signIns: {
            providers: [],
            accounts: [],
            quota: null,
            forges: {
              signIns: [{ host: "github.com", name: "GitHub", login: "octo", state, since: 1 }],
              hosts: [GITHUB],
            },
          },
        }),
      ])[0];
    const ok = signedIn("ok");
    expect(ok && computerForgeRowView(ok)).toEqual({
      tone: "ok",
      label: "signed in",
      title: "GitHub · octo",
      line: "clones and pushes",
      reauth: false,
    });
    const refused = signedIn("needs_reauth");
    expect(refused && computerForgeRowView(refused)).toMatchObject({
      tone: "danger",
      reauth: true,
    });
    const away = signedIn("unavailable");
    expect(away && computerForgeRowView(away)).toMatchObject({
      tone: "ring",
      label: "signed in · could not reach GitHub",
    });
  });

  it("says a computer is out of reach, and draws nothing for one that never said its hosts", () => {
    const rows = deviceForgeRows([
      computer({ deviceId: "mini", reach: "out-of-reach" }),
      computer({ deviceId: "older", signIns: { providers: [], accounts: [], quota: null } }),
      computer({ deviceId: "silent", signIns: null }),
    ]);
    expect(rows.map((row) => row.deviceId)).toEqual(["mini"]);
    expect(rows[0] && computerForgeRowView(rows[0])).toMatchObject({
      title: "GitHub",
      line: "not signed in to GitHub · out of reach",
    });
  });

  it("says a computer whose connection is being made is connecting", () => {
    const [row] = deviceForgeRows([computer({ deviceId: "mini", reach: "connecting" })]);
    expect(row && computerForgeRowView(row).line).toBe("not signed in to GitHub · connecting");
  });

  // docs/devices.md, "Restarting": its sign-ins name a restart as one.
  it("says a computer whose restart the home follows is restarting", () => {
    const [row] = deviceForgeRows([
      computer({ deviceId: "mini", reach: "out-of-reach", updating: true, restarting: true }),
    ]);
    expect(row && computerForgeRowView(row).line).toBe("not signed in to GitHub · restarting");
  });
});
