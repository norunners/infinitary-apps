import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOTICE_ACCEPTED } from "@shared/integrations";
import { afterEach, describe, expect, it } from "vitest";
import { type GoogleWorld, googleWorld } from "../../../../../tests/helpers/googleWorld";
import { seedTask } from "../../../tasks/seedTask";
import type { IntegrationCaller } from "../../binding";

/**
 * INF-10361, the captain's answer "Reads and changes: Infinitary asks only
 * before sends", as one rule (docs/integrations.md, "The rules"):
 * Infinitary puts its own card before a Google call exactly when the call is
 * a send not set to Always allowed, a read or change the person set to Asks
 * you, a read or change not set to Always allowed while the record of Asks
 * you choices cannot be read, or any call of an unsafe data reader but a
 * read the person saved at Always allowed (INF-10853, the captain's yes to
 * "a reader runs a Google read only when the captain saved an explicit Always
 * allowed grant for it"); every other Google call goes straight to Google,
 * and a call with a blank reason is refused before either, except a panel's,
 * whose reason is its manifest's.
 *
 * A bounded check: every case of caller x effect x the person's choice x the
 * record's state x reason, 4 x 3 x 3 x 3 x 2 = 216, each a call on the real
 * service with Google as the stand-in (`tests/helpers/googleStandIn.ts`).
 */

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const run of cleanup.splice(0).reverse()) await run();
});

const CALLERS = ["task", "firstmate", "reader", "panel"] as const;
const EFFECTS = ["reads", "changes", "sends"] as const;
const CHOICES = ["untouched", "asks", "always"] as const;
const RECORDS = ["readable", "missing", "unreadable"] as const;
const REASONS = ["given", "blank"] as const;
type Caller = (typeof CALLERS)[number];
type Effect = (typeof EFFECTS)[number];
type Choice = (typeof CHOICES)[number];
type Record_ = (typeof RECORDS)[number];
type Reason = (typeof REASONS)[number];
type Outcome = "refused" | "card" | "google";

const ACTION: Record<Effect, string> = {
  reads: "search_mail",
  changes: "label_message",
  sends: "send_message",
};

/** The rule above, worked out from its sentence alone. */
function expected(
  caller: Caller,
  effect: Effect,
  choice: Choice,
  record: Record_,
  reason: Reason,
): Outcome {
  if (reason === "blank" && caller !== "panel") return "refused";
  if (caller === "reader") return effect === "reads" && choice === "always" ? "google" : "card";
  if (choice === "always") return "google";
  if (effect === "sends") return "card";
  if (record === "unreadable") return "card";
  // A missing record holds no choice of the person's, so Google asks alone.
  if (choice === "asks" && record === "readable") return "card";
  return "google";
}

async function worldFor(choice: Choice, record: Record_): Promise<GoogleWorld> {
  const world = await googleWorld(cleanup);
  await world.integrations.signIn("google", NOTICE_ACCEPTED);
  seedTask(world.tasks, { id: "reader-1", title: "Read the inbox", status: "idle" });
  world.readers.add("reader-1");
  if (choice !== "untouched")
    for (const action of Object.values(ACTION)) {
      const row = world.integrations.view().integrations.find((entry) => entry.id === "google");
      world.integrations.setRule("google", action, choice === "always", row?.runsRevision);
    }
  const file = join(world.dir, "chosen-asks.json");
  if (record === "missing") rmSync(file, { force: true });
  else if (record === "unreadable") writeFileSync(file, "{ not json");
  // A readable record that holds no choice is an empty one.
  else if (choice !== "asks") writeFileSync(file, "{}");
  return world;
}

function callerOf(caller: Caller): IntegrationCaller {
  if (caller === "task") return { kind: "task", taskId: "task-1" };
  if (caller === "reader") return { kind: "task", taskId: "reader-1" };
  if (caller === "firstmate") return { kind: "firstmate" };
  return {
    kind: "panel",
    panel: {
      key: "workspace:inbox-board",
      title: "Inbox board",
      uses: [{ integration: "Google", actions: Object.values(ACTION), why: "Shows your mail." }],
    },
  };
}

const kept = (world: GoogleWorld) =>
  (world.tasks.get("task-1")?.delivery?.writeAsks?.length ?? 0) +
  (world.tasks.get("reader-1")?.delivery?.writeAsks?.length ?? 0) +
  world.firstmateAsks.length +
  world.panelAsks.length;

async function observed(
  world: GoogleWorld,
  messageId: string,
  caller: Caller,
  effect: Effect,
  reason: Reason,
): Promise<string> {
  const inputs: Record<Effect, unknown> = {
    reads: { query: "invoice", max: 5 },
    changes: { id: messageId, add: ["receipts"] },
    sends: { to: ["lena@ortiz-studio.com"], subject: "Got it", body: "Thanks, Lena." },
  };
  const asksBefore = kept(world);
  const googleBefore = world.google.calls("gmail").length;
  const answer = await world.integrations.call(
    callerOf(caller),
    "Google",
    ACTION[effect],
    inputs[effect],
    reason === "given" ? "To file Lena's invoice, as the captain asked." : "  ",
  );
  const asked = kept(world) > asksBefore;
  const reached = world.google.calls("gmail").length > googleBefore;
  if (asked && !reached) return "card";
  if (reached && !asked) return "google";
  if (!asked && !reached && answer.refused === "invalid") return "refused";
  return `unexpected: asked ${asked}, reached ${reached}, ${answer.refused ?? "ran"}: ${answer.text}`;
}

describe("Infinitary's card before a Google call, over every bounded case", () => {
  for (const choice of CHOICES)
    for (const record of RECORDS)
      it(`holds for every caller, effect and reason with the choice ${choice} and the record ${record}`, async () => {
        const world = await worldFor(choice, record);
        const messageId = world.google.deliver({
          from: "Lena Ortiz <lena@ortiz-studio.com>",
          subject: "Invoice 2214 for the October shoot",
          text: "Hi Ada,\n\nThe invoice for the October shoot is attached.\n\nThanks,\nLena",
        });
        const got: Record<string, string> = {};
        const want: Record<string, string> = {};
        for (const caller of CALLERS)
          for (const effect of EFFECTS)
            for (const reason of REASONS) {
              const key = `${caller} ${effect} reason ${reason}`;
              got[key] = await observed(world, messageId, caller, effect, reason);
              want[key] = expected(caller, effect, choice, record, reason);
            }
        expect(got).toEqual(want);
      });
});
