import { X509Certificate } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { parsePairingLink } from "@shared/devices";
import type { FmEvent } from "@shared/events";
import type { RepoView } from "@shared/repos";
import { resolveTakingWork } from "@shared/workComputer";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { setDeviceAbility } from "./abilityChanges";
import { createKeyIdentity } from "./identity";
import { DevicePairing } from "./pairing";

/**
 * The captain turning Can take work off for a computer (docs/devices.md,
 * "What a computer can do"; outside request #341): no new task is placed
 * there, its projects run on the first mate's computer after, and Activity
 * says what changed and on which computer's window. The real pairing over a
 * scratch folder; the projects are a stand-in that keeps what it was told.
 */

const made: DevicePairing[] = [];
afterEach(() => {
  for (const pairing of made.splice(0)) pairing.dispose();
});

function joined(names: string[]) {
  const pairing = new DevicePairing({
    dir: join(scratchDir("ability-changes-"), "devices"),
    onProblem: () => {},
    interfaces: () => ({}),
    ownUid: 501,
  });
  made.push(pairing);
  const ids = names.map((name) => {
    const key = createKeyIdentity(name);
    const outcome = pairing.claim(
      {
        code: parsePairingLink(pairing.invite({ kind: "mac" }).link).code,
        kind: "mac",
        name,
        user: { name: "builder", uid: 502 },
      },
      {
        headers: {},
        socket: {
          remoteAddress: "192.168.1.30",
          getPeerX509Certificate: () => new X509Certificate(key.cert),
        },
      } as unknown as IncomingMessage,
    );
    if (!outcome.ok) throw new Error(outcome.reason);
    return outcome.grant.deviceId;
  });
  return { pairing, ids };
}

function projects(runsOn: Record<string, string | null>) {
  const kept = new Map(Object.entries(runsOn));
  return {
    kept,
    list: () =>
      [...kept].map(([id, on]) => ({ id, ...(on ? { runsOn: on } : {}) }) as unknown as RepoView),
    setRunsOn: (id: string, deviceId: string | null) => {
      kept.set(id, deviceId);
      return { id, name: id, ...(deviceId ? { runsOn: deviceId } : {}) } as unknown as RepoView;
    },
  };
}

describe("turning off Can take work", () => {
  it("moves the computer's projects to the first mate's computer and says so in Activity", () => {
    const { pairing, ids } = joined(["Mac mini", "MacBook Air"]);
    const [mini, air] = ids as [string, string];
    const repos = projects({ site: mini, app: air, notes: null });
    const events: FmEvent[] = [];

    const answer = setDeviceAbility(
      { devices: pairing, repos, broadcastEvent: (event) => events.push(event) },
      mini,
      "work",
      false,
      air,
    );

    expect(answer).toEqual({ ok: true });
    expect(Object.fromEntries(repos.kept)).toEqual({ site: null, app: air, notes: null });
    expect(events).toEqual([
      {
        type: "device_ability",
        deviceId: mini,
        name: "Mac mini",
        ability: "work",
        on: false,
        changedOn: "MacBook Air",
      },
      // Settings, another computer's window and the phone read a project's Runs on again on this.
      expect.objectContaining({
        type: "repo_runs_on",
        repoId: "site",
        name: "site",
        runsOn: null,
        text: "site runs on this computer now. Its next task starts here.",
      }),
    ]);
    // A new task named for it is refused with the way to turn it back on.
    expect(() => resolveTakingWork("Mac mini", pairing.list())).toThrow(
      "Mac mini takes no work. Turn on Can take work for it in Settings → Devices.",
    );
    expect(resolveTakingWork("MacBook Air", pairing.list())).toBe(air);

    // Turned on from this computer: no projects move back, and Activity names no window.
    setDeviceAbility(
      { devices: pairing, repos, broadcastEvent: (event) => events.push(event) },
      mini,
      "work",
      true,
      undefined,
    );
    expect(Object.fromEntries(repos.kept)).toEqual({ site: null, app: air, notes: null });
    expect(events.at(-1)).toEqual({
      type: "device_ability",
      deviceId: mini,
      name: "Mac mini",
      ability: "work",
      on: true,
    });
    expect(resolveTakingWork("Mac mini", pairing.list())).toBe(mini);
  });

  it("changes nothing and says nothing when the switch is refused", () => {
    const { pairing, ids } = joined(["Mac mini"]);
    const [mini] = ids as [string];
    const repos = projects({ site: mini });
    const events: FmEvent[] = [];
    const turn = (ability: "control" | "work") =>
      setDeviceAbility(
        { devices: pairing, repos, broadcastEvent: (event) => events.push(event) },
        mini,
        ability,
        false,
        undefined,
      );

    expect(turn("control")).toEqual({ ok: true });
    expect(turn("work")).toEqual({ ok: false, refused: "last" });
    expect(Object.fromEntries(repos.kept)).toEqual({ site: mini });
    expect(events.map((event) => event.type === "device_ability" && event.ability)).toEqual([
      "control",
    ]);
  });
});
