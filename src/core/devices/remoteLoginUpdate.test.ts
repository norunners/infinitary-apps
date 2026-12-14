import { randomBytes } from "node:crypto";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { deviceLabel } from "@shared/devices";
import {
  LOCAL_YES_NO_RUN,
  LOCAL_YES_REFUSED,
  LOCAL_YES_WAITING,
  REMOTE_LOGIN_TIME_LIMIT_MS,
  remoteLoginWords,
} from "@shared/remoteLogin";
import { afterEach, describe, expect, it, vi } from "vitest";
import { churnDisk } from "../../../tests/helpers/diskChurn";
import { reachMark } from "../../../tests/helpers/reachMark";
import {
  addChecked,
  closeEach,
  escapeRegExp,
  home,
  otherUser,
  packedSize,
  server,
  standInBundle,
  THEIR_UID,
} from "../../../tests/helpers/remoteLoginHome";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SSH_SERVER_AVAILABLE } from "../../../tests/helpers/sshServer";
import {
  addStandInPayload,
  STAND_IN_APP,
  standInFirstmate,
} from "../../../tests/helpers/standInFirstmate";
import { packApp } from "./appArchive";
import { sendCopy } from "./farBuilds";
import { UPDATE_STARTING } from "./remoteDownload";
import { RemoteLoginRefusedError } from "./remoteLogin";
import { runSsh } from "./ssh";

/**
 * Updating, and removing what it set up on, a computer added by its address
 * (docs/devices.md, "Adding a computer by its address"), and what each says
 * when the time limit, the removal or the session there stops it, over a
 * real SSH server (`tests/helpers/remoteLoginHome.ts`).
 */

// Real processes: sshd, ssh, tar, curl and openssl (Mac slowest per-case
// fastest 2.1 s, docs/test-cohorts.md "Budgets").
vi.setConfig({ testTimeout: 15_000 });

// Each stays the real one but where a case stands in for the session that
// carries the copy, and is the real one again after it.
vi.mock("./ssh", async (importOriginal) => {
  const real = await importOriginal<typeof import("./ssh")>();
  return { ...real, runSsh: vi.fn(real.runSsh) };
});
vi.mock("./farBuilds", async (importOriginal) => {
  const real = await importOriginal<typeof import("./farBuilds")>();
  return { ...real, sendCopy: vi.fn(real.sendCopy) };
});

afterEach(async () => {
  const ssh = await vi.importActual<typeof import("./ssh")>("./ssh");
  const builds = await vi.importActual<typeof import("./farBuilds")>("./farBuilds");
  vi.mocked(runSsh).mockImplementation(ssh.runSsh);
  vi.mocked(sendCopy).mockImplementation(builds.sendCopy);
});
afterEach(closeEach);

describe.runIf(SSH_SERVER_AVAILABLE)("adding a Mac by its address over Remote Login", () => {
  it("updates Firstmate on a Mac added by its address, and removes what it set up there", async () => {
    const sshd = await server();
    const them = otherUser();
    const record = join(scratchDir("infinitary-remote-record-"), "started");
    const bundle = standInBundle(record);
    const at = await home({ ssh: sshd.ssh({ remote: them.env }), bundle });
    const device = await addChecked(at.remote, sshd.address);
    at.said.splice(0);

    // Update: this Mac's Firstmate goes there again and starts as `work update`,
    // its crew paused first, before anything there stops (INF-721 friction 9).
    const startedWhenPaused: string[] = [];
    const pause = async () => {
      startedWhenPaused.push(existsSync(record) ? readFileSync(record, "utf8") : "");
    };
    expect(await at.remote.update(device.id, { pause })).toMatchObject({ id: device.id });
    expect(startedWhenPaused).toHaveLength(1);
    expect(startedWhenPaused[0]).not.toContain("work update");
    expect(at.lines()).toEqual([
      remoteLoginWords.updating(device),
      remoteLoginWords.starting(deviceLabel(device)),
      remoteLoginWords.updated(device, "running"),
    ]);
    // It is checked there to be this home's computer before anything changes,
    // and told it runs on this Mac, as the look found it when it was added.
    const expected = `--home ${at.pairing.identity().pin} --device ${device.id}`;
    expect(device.onThisMac).toBe(true);
    expect(readFileSync(record, "utf8")).toMatch(
      new RegExp(
        `^started: work update --fetched /.+/${escapeRegExp(STAND_IN_APP)} --from-home ${expected} --on-home-mac true$`,
        "m",
      ),
    );
    at.said.splice(0);

    // Remove: the copy kept there removes what Firstmate set up.
    const kept = join(them.work, "app", STAND_IN_APP);
    cpSync(bundle, kept, { recursive: true });
    expect(await at.remote.removeThere(device)).toBe(true);
    expect(at.lines()).toEqual([
      remoteLoginWords.removing(device),
      remoteLoginWords.removedThere(device, 0),
    ]);
    expect(readFileSync(record, "utf8")).toContain(
      `started: work remove --from-home ${expected}\n`,
    );
  });

  // INF-11233: a count said after Starting put the row back to "Sending…"
  // for as long as the update ran there. Here that Mac says it starts a
  // second before it reads the copy, which is bigger than SSH holds in
  // flight, so this Mac is still sending when it hears it. Only a Mac's copy
  // is counted.
  it.runIf(process.platform === "darwin")(
    "says Starting after the copy's last count, even when that Mac starts before this Mac's copy ends",
    async () => {
      const sshd = await server();
      const them = otherUser();
      const record = join(scratchDir("infinitary-remote-record-"), "started");
      const bundle = standInBundle(record);
      addStandInPayload(bundle, randomBytes(4_000_000));
      const kept = 'F="$T/.firstmate.tgz"';
      const ssh = sshd.ssh({
        remote: them.env,
        programs: { [kept]: `printf "${UPDATE_STARTING}\\n"; sleep 1; ${kept}` },
      });
      const at = await home({ ssh, bundle });
      const device = await addChecked(at.remote, sshd.address);
      at.said.splice(0);

      expect(await at.remote.update(device.id)).toMatchObject({ id: device.id });
      const order = at.said.map((event) => event.copy?.state ?? event.stage);
      expect(order.filter((state) => state === "starting")).toHaveLength(1);
      expect(order.slice(order.indexOf("starting"))).toEqual(["starting", "done"]);
      expect(order.lastIndexOf("sending")).toBe(order.indexOf("starting") - 1);
      // Its last count still says all it sent.
      expect(at.sending().at(-1)?.copy?.sent).toBe(await packedSize(bundle));
      expect(readFileSync(record, "utf8")).toContain("started: work update");
    },
  );

  // A save that lost the computer refuses its update as out of reach (docs/devices.md,
  // "Saving work before an update"), as the connection's own route does.
  it("refuses the update as out of reach when its crew's work could not be saved, and starts nothing there", async () => {
    const sshd = await server();
    const them = otherUser();
    const record = join(scratchDir("infinitary-remote-record-"), "started");
    const at = await home({ ssh: sshd.ssh({ remote: them.env }), bundle: standInBundle(record) });
    const device = await addChecked(at.remote, sshd.address);
    at.said.splice(0);

    const updating = at.remote.update(device.id, { pause: async (lost) => lost() });
    await expect(updating).rejects.toMatchObject({ refusal: "out-of-reach" });
    expect(existsSync(record) ? readFileSync(record, "utf8") : "").not.toContain("work update");
    const refused = remoteLoginWords.refused("out-of-reach", {
      address: sshd.address,
      doing: "update",
      name: deviceLabel(device),
    });
    expect(at.lines()).toEqual([remoteLoginWords.updating(device), ...refused]);
  });

  // INF-325: "Could not reach kunchen@mac-home." after the 30-minute limit
  // stopped an update; SSH exits 255 once stopped, which is not why.
  // INF-2578: other unit rounds churning the disk beside it once kept the
  // step that computer reached from being seen, and it ran out its budget.
  it("says the time limit stopped an update before it started there, never that it could not reach that computer", async () => {
    const sshd = await server();
    const them = otherUser();
    const record = join(scratchDir("infinitary-remote-record-"), "started");
    const held = scratchDir("infinitary-held-check-");
    const ready = join(held, "ready");
    const resume = join(held, "resume");
    // That computer checks and unpacks the copy it got for longer than the limit.
    // It reads the copy to its end first: this Mac ends the copy only once
    // the copy's two minutes with nothing moving have handed over to the time
    // limit, so a step reached before the end would let the fake clock's jump
    // stop the update for nothing moving instead.
    const marker = `printf "${UPDATE_STARTING}`;
    const ssh = sshd.ssh({
      remote: them.env,
      programs: {
        [marker]: `cat >/dev/null; printf reached >> "${ready}"; while [ ! -f "${resume}" ]; do sleep 1; done; ${marker}`,
      },
    });
    const at = await home({ ssh, bundle: standInBundle(record) });
    const device = await addChecked(at.remote, sshd.address);
    at.said.splice(0);
    const churn = await churnDisk();
    const checking = reachMark(ready);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const updating = at.remote.update(device.id).catch((error: unknown) => error);
      await checking;
      await vi.advanceTimersByTimeAsync(REMOTE_LOGIN_TIME_LIMIT_MS);
      const refused = await updating;
      const lines = remoteLoginWords.stopped(deviceLabel(device), "update", "timeout");
      expect(refused).toBeInstanceOf(RemoteLoginRefusedError);
      expect((refused as Error).message).toBe(lines.join("\n"));
      expect(at.lines().slice(-2)).toEqual([...lines]);
      expect(readFileSync(record, "utf8")).not.toContain("started: work update");
    } finally {
      vi.useRealTimers();
      writeFileSync(resume, "resume");
      await churn.stop();
    }
  });

  // INF-325: setting up has the same limit, on its own SSH connection.
  it("says the time limit stopped setting it up, never that it could not reach that computer", async () => {
    const sshd = await server();
    const them = otherUser();
    const record = join(scratchDir("infinitary-remote-record-"), "started");
    const held = scratchDir("infinitary-held-join-");
    const gate = {
      when: "join" as const,
      ready: join(held, "ready"),
      resume: join(held, "resume"),
    };
    const bundle = standInFirstmate(record, THEIR_UID, {
      joined: "at-login",
      updated: "none",
      startGate: gate,
    });
    const at = await home({ ssh: sshd.ssh({ remote: them.env }), bundle });
    const joining = reachMark(gate.ready);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const adding = addChecked(at.remote, sshd.address).catch((error: unknown) => error);
      await joining;
      // The limit, then the wait the connection gets to end by itself.
      await vi.advanceTimersByTimeAsync(REMOTE_LOGIN_TIME_LIMIT_MS + 10_000);
      const refused = await adding;
      const lines = remoteLoginWords.stopped("Mac mini", "add", "timeout");
      expect(refused).toBeInstanceOf(RemoteLoginRefusedError);
      expect((refused as Error).message).toBe(lines.join("\n"));
      expect(at.lines().slice(-2)).toEqual([...lines]);
      expect(at.pairing.list()).toEqual([]);
    } finally {
      vi.useRealTimers();
      writeFileSync(gate.resume, "resume");
    }
  });

  it("says when it could not remove all it set up there, and that the computer tries again at its next login", async () => {
    const sshd = await server();
    const them = otherUser();
    const record = join(scratchDir("infinitary-remote-record-"), "started");
    const stuck = join(them.work, "worktrees", "t-clean");
    const bundle = standInFirstmate(record, THEIR_UID, {
      joined: "at-login",
      updated: "running",
      removed: { firstmate: "removed", kept: [], unremoved: [stuck] },
    });
    const at = await home({ ssh: sshd.ssh({ remote: them.env }), bundle });
    const device = await addChecked(at.remote, sshd.address);
    cpSync(bundle, join(them.work, "app", STAND_IN_APP), { recursive: true });
    at.said.splice(0);

    // It let the home go already, so nothing is left there for it to hear.
    expect(await at.remote.removeThere(device)).toBe(true);
    expect(at.lines()).toEqual([
      remoteLoginWords.removing(device),
      ...remoteLoginWords.notAllRemovedThere(device, 0),
    ]);
    expect(at.lines()).not.toContain(remoteLoginWords.removedThere(device, 0));
    expect(at.said.slice(-2).map((event) => [event.stage, event.tone])).toEqual([
      ["done", "warn"],
      ["done", "warn"],
    ]);
  });

  // An administrator's lock at Stable there (docs/managed-policy.md, "The
  // update channel"): the work mode refuses an alpha, and the home says why.
  it("says the organization keeps that computer on stable releases when it refuses an alpha", async () => {
    const sshd = await server();
    const them = otherUser();
    const record = join(scratchDir("infinitary-remote-record-"), "started");
    const bundle = standInFirstmate(record, THEIR_UID, {
      joined: "at-login",
      updated: "running",
      updateRefused: { firstmate: "refused", reason: "policy-stable" },
    });
    const at = await home({
      ssh: sshd.ssh({ remote: them.env }),
      bundle,
      version: "0.9.1-alpha.3",
    });
    const device = await addChecked(at.remote, sshd.address);
    at.said.splice(0);

    const refused = await at.remote
      .update(device.id, { pause: async () => {} })
      .catch((error: unknown) => error);
    const said = remoteLoginWords.policyStable(deviceLabel(device), "0.9.1-alpha.3");
    expect(refused).toBeInstanceOf(RemoteLoginRefusedError);
    expect((refused as Error).message).toBe(said.join("\n"));
    expect(at.lines().slice(-2)).toEqual(said);
  });

  // A yes on that computer (docs/managed-policy.md, "A yes on this computer"):
  // the work mode there refuses an update its person has not allowed, and the
  // home says it waits for them, or that they said Not now.
  it.each([
    [LOCAL_YES_WAITING, "waiting"],
    [LOCAL_YES_REFUSED, "refused"],
    [LOCAL_YES_NO_RUN, "no-run"],
  ] as const)(
    "says the update waits for the person at that computer (%s)",
    async (reason, state) => {
      const sshd = await server();
      const them = otherUser();
      const record = join(scratchDir("infinitary-remote-record-"), "started");
      const bundle = standInFirstmate(record, THEIR_UID, {
        joined: "at-login",
        updated: "running",
        updateRefused: { firstmate: "refused", reason },
      });
      const at = await home({ ssh: sshd.ssh({ remote: them.env }), bundle });
      const device = await addChecked(at.remote, sshd.address);
      at.said.splice(0);

      const refused = await at.remote
        .update(device.id, { pause: async () => {} })
        .catch((error: unknown) => error);
      const said = remoteLoginWords.localYes(deviceLabel(device), state);
      expect(said[0]).toBe(
        {
          waiting: `Waiting for a yes on ${deviceLabel(device)}.`,
          refused: `Not now, said the person at ${deviceLabel(device)}.`,
          "no-run": `Infinitary is not running on ${deviceLabel(device)}, so nothing there can ask its person for a yes. Start Infinitary there, then update again.`,
        }[state],
      );
      expect(refused).toBeInstanceOf(RemoteLoginRefusedError);
      expect((refused as Error).message).toBe(said.join("\n"));
      expect(at.lines().slice(-2)).toEqual(said);
    },
  );

  it("says nothing of this Firstmate's was there to remove when that Mac runs work for another Firstmate now", async () => {
    const sshd = await server();
    const them = otherUser();
    const record = join(scratchDir("infinitary-remote-record-"), "started");
    // The work mode there refuses another home's folder, and touches nothing.
    const bundle = standInFirstmate(record, THEIR_UID, {
      joined: "at-login",
      updated: "running",
      removed: { firstmate: "refused", reason: "other-home" },
    });
    const at = await home({ ssh: sshd.ssh({ remote: them.env }), bundle });
    const device = await addChecked(at.remote, sshd.address);
    cpSync(bundle, join(them.work, "app", STAND_IN_APP), { recursive: true });
    at.said.splice(0);

    // Nothing of this home's is there to hear it, and nothing was removed.
    expect(await at.remote.removeThere(device)).toBe(true);
    expect(at.lines()).toEqual([
      remoteLoginWords.removing(device),
      remoteLoginWords.nothingThere(device),
    ]);
    expect(at.said.at(-1)).toMatchObject({ stage: "done", tone: "info", deviceId: device.id });
  });

  it("says when the session there refused to run it in the background, after adding and after updating", async () => {
    const sshd = await server();
    const them = otherUser();
    const record = join(scratchDir("infinitary-remote-record-"), "started");
    const bundle = standInFirstmate(record, THEIR_UID, { joined: "failed", updated: "failed" });
    const at = await home({ ssh: sshd.ssh({ remote: them.env }), bundle });

    const device = await addChecked(at.remote, sshd.address);
    expect(at.lines()).toEqual([
      remoteLoginWords.reaching(sshd.address),
      remoteLoginWords.settingUp("Mac mini"),
      remoteLoginWords.starting("Mac mini"),
      ...remoteLoginWords.notInBackground(device, "add"),
    ]);
    // Never the next login: no login starts what that session refused.
    expect(at.lines()).not.toContain(remoteLoginWords.atLogin(device));
    expect(at.said.slice(-2).map((event) => [event.stage, event.tone])).toEqual([
      ["done", "warn"],
      ["done", "warn"],
    ]);
    at.said.splice(0);

    await at.remote.update(device.id);
    expect(at.lines()).toEqual([
      remoteLoginWords.updating(device),
      remoteLoginWords.starting(deviceLabel(device)),
      remoteLoginWords.updated(device, "failed"),
      ...remoteLoginWords.notInBackground(device, "update"),
    ]);
    expect(at.lines()).not.toContain(remoteLoginWords.updated(device, "running"));
    expect(at.said.slice(-2).every((event) => event.tone === "warn")).toBe(true);
  });
});

/**
 * The rule (docs/devices.md, "How far the copy has gone"): wherever a Mac
 * says it starts the update among the pieces of the copy this Mac sends it,
 * Devices says every count the copy's pace allows, its last with all it
 * sent, then Starting once, and no count after Starting (INF-11233). A
 * bounded check: every place that line can land - before the first piece,
 * after each piece, or after this Mac heard the copy end - for a copy of one
 * to four pieces of this Mac's real packed copy, said at every piece or only
 * at its first bytes and its end, runs the real update. Only the session
 * that carries the copy stands in, so the line lands exactly there; the add
 * and the update's steps before that session go over the real SSH server.
 * Only a Mac's copy is counted.
 */
describe.runIf(SSH_SERVER_AVAILABLE && process.platform === "darwin")(
  "Starting after the copy's last count, wherever that Mac says it starts",
  () => {
    /** How often the count is said while the copy moves: every piece, or its first bytes and its end. */
    const paces = [
      { name: "every piece", everyMs: 0 },
      { name: "first bytes and end", everyMs: Number.POSITIVE_INFINITY },
    ] as const;
    const mostPieces = 4;

    /** The stand-in bundle as this Mac packs it to send, read whole. */
    const packed = async (bundle: string) => {
      const chunks: Buffer[] = [];
      for await (const chunk of packApp(bundle).stdout) chunks.push(chunk as Buffer);
      return Buffer.concat(chunks);
    };

    // One add over the real sshd, then eighteen updates (Mac per-case fastest
    // 4.1 s, docs/test-cohorts.md "Budgets").
    it.each(paces)(
      "holds for every place the line can land, counted at $name",
      async (pace) => {
        const sshd = await server();
        const them = otherUser();
        const record = join(scratchDir("infinitary-remote-record-"), "started");
        const bundle = standInBundle(record);
        // Bytes that do not compress, so each piece is a real share of the copy.
        addStandInPayload(bundle, randomBytes(200_000));
        const copy = await packed(bundle);
        const at = await home({
          ssh: sshd.ssh({ remote: them.env }),
          bundle,
          copyEveryMs: pace.everyMs,
        });
        const device = await addChecked(at.remote, sshd.address);
        const real = await vi.importActual<typeof import("./ssh")>("./ssh");

        let cases = 0;
        for (let count = 1; count <= mostPieces; count += 1) {
          const size = Math.ceil(copy.length / count);
          const pieces = Array.from({ length: count }, (_, index) =>
            copy.subarray(index * size, Math.min(copy.length, (index + 1) * size)),
          );
          // 0 is before the first piece, 1 to count after that piece, count + 1 once the copy ended.
          for (let lands = 0; lands <= count + 1; lands += 1) {
            let line = () => {};
            vi.mocked(sendCopy).mockImplementation(async (_build, sink, sent) => {
              for (const [index, piece] of pieces.entries()) {
                sink.write(piece);
                sent?.(piece.length);
                if (lands === index + 1) line();
                // The next piece reaches this Mac on a later turn, as a pipe's does.
                await new Promise((resolve) => setImmediate(resolve));
              }
            });
            vi.mocked(runSsh).mockImplementation(async (options) => {
              if (!options.command?.some((word) => word.includes("work update")))
                return real.runSsh(options);
              const activity = Object.assign(() => {}, { end: () => {} });
              line = () => options.onLine?.(UPDATE_STARTING, activity);
              const sink = new PassThrough();
              sink.resume();
              if (lands === 0) line();
              await options.stdin?.(sink, activity);
              if (lands === count + 1) line();
              sink.end();
              return {
                code: 0,
                stdout: `${UPDATE_STARTING}\n{"firstmate":"updated","background":"running"}\n`,
                stderr: "",
              };
            });

            at.said.splice(0);
            await at.remote.update(device.id);
            const where = `${count} piece(s), the line ${lands === 0 ? "first" : lands > count ? "after the copy ended" : `after piece ${lands}`}`;
            const sums = pieces.map((_, index) =>
              pieces.slice(0, index + 1).reduce((total, piece) => total + piece.length, 0),
            );
            const counts =
              pace.everyMs === 0 ? sums : count === 1 ? [copy.length] : [sums[0], copy.length];
            expect(
              at.said.map((event) => event.copy?.state ?? event.stage),
              where,
            ).toEqual(["updating", ...counts.map(() => "sending"), "starting", "done"]);
            expect(
              at.sending().map((event) => event.copy?.sent),
              where,
            ).toEqual(counts);
            expect(at.lines().at(-2), where).toBe(remoteLoginWords.starting(deviceLabel(device)));
            cases += 1;
          }
        }
        expect(cases).toBe(3 + 4 + 5 + 6);
      },
      25_000,
    );
  },
);
