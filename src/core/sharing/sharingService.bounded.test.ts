import { PolicyLocked } from "@shared/managedPolicy";
import { DEFAULT_SHARING } from "@shared/sharing";
import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import type { TelemetryClient } from "../telemetry";
import { SharingService } from "./sharingService";

/**
 * The approved policy-locked-switches plan (docs/managed-policy.md,
 * docs/sharing.md), as one sentence: while `disableDiagnostics` holds,
 * Diagnostics keeps no install ID, phone ID or waiting event and starts no
 * send, whatever order events, a phone's events, the notice, the switch,
 * the phone list, the policy and a settling send come in; turning it on is
 * refused, turning it off is taken; and only the policy's release brings the
 * person's own switch back.
 *
 * The policy's read can turn locked before its notice lands (the owner
 * reads the file, then tells each subscriber in turn), so `lockRead` turns
 * the read alone: in that gap nothing new may be kept and no send may start,
 * while what was kept goes when the notice comes.
 *
 * A bounded check: every sequence of up to four of the operations below,
 * each on a fresh real SharingService over a real settings store. The
 * expected state is worked out here from the sentence, never read from the
 * service.
 */

const PHONE = "device-iphone";

class Wire implements TelemetryClient {
  sent = 0;
  /** What the endpoint answers; false keeps events waiting. */
  accept = false;
  async send(): Promise<boolean> {
    this.sent += 1;
    return this.accept;
  }
  async close(): Promise<void> {}
}

/** Lets a run of sends, each a resolved promise and then the next, land. */
async function settle(): Promise<void> {
  for (let index = 0; index < 40; index += 1) await Promise.resolve();
}

const OPERATIONS = [
  "record",
  "phone",
  "viewed",
  "on",
  "off",
  "dropPhones",
  "lock",
  "lockRead",
  "unlock",
  "accept",
  "settle",
] as const;
type Operation = (typeof OPERATIONS)[number];

function* sequencesUpTo(length: number): Generator<Operation[]> {
  yield [];
  if (length === 0) return;
  for (const op of OPERATIONS) for (const rest of sequencesUpTo(length - 1)) yield [op, ...rest];
}

describe("while the policy turns Diagnostics off, nothing is kept or sent", () => {
  it("for every sequence of up to four operations", async () => {
    const settings = new SettingsStore(openInMemoryDatabase());
    const wrong: string[] = [];
    let cases = 0;
    for (const sequence of sequencesUpTo(4)) {
      cases += 1;
      settings.setSharing(DEFAULT_SHARING);
      const wire = new Wire();
      let locked = false;
      // Whether the service has heard the policy as it reads now.
      let noticed = true;
      let minted = 0;
      const service = new SharingService({
        settings,
        emit: () => undefined,
        raw: wire,
        telemetryConfig: { websiteID: "site-1", app: "firstmate-3000", version: "1.2.3" },
        destination: "a.example.com",
        decisions: { list: () => [], count: () => 0 },
        newInstallId: () => `00000000-0000-4000-8000-${String(++minted).padStart(12, "0")}`,
        diagnosticsLocked: () => locked,
      });
      service.start();
      // The person's own switch, from the sentence: on by default, off when
      // they turn it off, on again only when they turn it on unlocked.
      let personOn = DEFAULT_SHARING.diagnostics.enabled;
      const fail = (at: number, what: string) => {
        if (wrong.length < 5) wrong.push(`${sequence.join(",")} @${at}: ${what}`);
      };
      for (const [at, op] of sequence.entries()) {
        const sentBefore = wire.sent;
        const rowBefore = settings.getSharing().diagnostics;
        switch (op) {
          case "record":
            service.record({ name: "main_agent_turn_end", data: { trigger: "captain" } });
            break;
          case "phone":
            service.recordPhone(
              PHONE,
              { name: "ios_launch", data: { device: "iphone" } },
              "0.1.0",
              1,
            );
            break;
          case "viewed":
            service.markViewed("diagnostics");
            break;
          case "on":
            try {
              service.setSwitch("diagnostics", true);
              if (locked) fail(at, "turning on was taken while locked");
              else personOn = true;
            } catch (caught) {
              if (!locked || !(caught instanceof PolicyLocked)) throw caught;
            }
            break;
          case "off":
            service.setSwitch("diagnostics", false);
            personOn = false;
            break;
          case "dropPhones":
            service.keepPhones(() => false);
            break;
          case "lock":
            locked = true;
            noticed = true;
            service.policyChanged();
            break;
          case "lockRead":
            if (!locked) noticed = false;
            locked = true;
            break;
          case "unlock":
            locked = false;
            noticed = true;
            service.policyChanged();
            break;
          case "accept":
            wire.accept = true;
            break;
          case "settle":
            await settle();
            break;
        }
        const row = settings.getSharing().diagnostics;
        const view = service.get();
        if (row.enabled !== personOn) fail(at, `the kept switch is ${row.enabled}`);
        if (locked) {
          if (wire.sent !== sentBefore) fail(at, "a send started while locked");
          if (view.diagnostics.enabled || view.diagnosticsLocked !== true)
            fail(at, "the view does not say locked and off");
          if (row.pending.length > rowBefore.pending.length)
            fail(at, "an event was kept while locked");
          if (Object.keys(row.phones).length > Object.keys(rowBefore.phones).length)
            fail(at, "a phone ID was kept while locked");
          if (row.installId !== null && row.installId !== rowBefore.installId)
            fail(at, "an install ID was made while locked");
          if (noticed) {
            if (row.installId !== null) fail(at, "an install ID is kept while locked");
            if (row.pending.length > 0) fail(at, "an event waits while locked");
            if (Object.keys(row.phones).length > 0) fail(at, "a phone ID is kept while locked");
          }
        } else {
          if (view.diagnostics.enabled !== personOn)
            fail(at, "the view does not follow the switch");
          if (personOn !== (row.installId !== null))
            fail(at, `install ID ${row.installId} with the switch ${personOn ? "on" : "off"}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    // 1 + 11 + 121 + 1331 + 14641 sequences.
    expect(cases).toBe(16_105);
  });
});
