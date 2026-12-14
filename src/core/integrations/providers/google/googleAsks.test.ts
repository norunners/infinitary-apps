import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOTICE_ACCEPTED } from "@shared/integrations";
import { afterEach, describe, expect, it } from "vitest";
import { type GoogleWorld, googleWorld } from "../../../../../tests/helpers/googleWorld";
import { IntegrationSettingsStore } from "../../store";

/**
 * INF-10361, the captain's answer "Reads and changes: Infinitary asks only
 * before sends": Google asks the person itself before reading or changing
 * what others own or see, so its reads and changes start at Google asks
 * (Always allowed, with no card of Infinitary's) and only its send keeps
 * Infinitary's question. An action the person sets to Asks you stays there;
 * every call carries the agent's reason, which Google's question shows; an
 * unsafe data reader keeps its own card.
 *
 * Google is the stand-in (`tests/helpers/googleStandIn.ts`).
 */

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const run of cleanup.splice(0).reverse()) await run();
});

const ARRIVING = {
  from: "Lena Ortiz <lena@ortiz-studio.com>",
  subject: "Invoice 2214 for the October shoot",
  text: "Hi Ada,\n\nThe invoice for the October shoot is attached. Payment is due by Nov 4.\n\nThanks,\nLena",
};
const REASON = "To file Lena's invoice, as the captain asked.";

async function signedIn(before?: (dir: string) => void): Promise<GoogleWorld> {
  const world = await googleWorld(cleanup, undefined, false, async (dir) => before?.(dir));
  await world.integrations.signIn("google", NOTICE_ACCEPTED);
  return world;
}

const asksOf = (world: GoogleWorld) => world.tasks.get("task-1")?.delivery?.writeAsks ?? [];
const google = (world: GoogleWorld) => {
  const row = world.integrations.view().integrations.find((entry) => entry.id === "google");
  if (!row) throw new Error("Google is not connected");
  return row;
};
const ruleOf = (world: GoogleWorld, name: string) =>
  google(world).actions.find((action) => action.name === name)?.rule;

describe("Google asks alone before its reads and changes", () => {
  it("runs a read and a change with the agent's reason and no card of Infinitary's, and keeps the card before a send", async () => {
    const world = await signedIn();
    const id = world.google.deliver(ARRIVING);
    const task = world.integrations.forTask("task-1");

    const read = await task.call(
      "Google",
      "search_mail",
      { query: "invoice", max: 5 },
      undefined,
      REASON,
    );
    expect(read.refused).toBeUndefined();
    expect(read.text).toContain("Invoice 2214");
    const label = await task.call(
      "Google",
      "label_message",
      { id, add: ["receipts"] },
      undefined,
      REASON,
    );
    expect(label.refused).toBeUndefined();
    expect(world.google.mail.get(id)?.labelIds?.length).toBeGreaterThan(0);
    expect(asksOf(world)).toEqual([]);
    // The crewmate's list says Google asks itself, so a call held on Google's question is expected.
    const [listed] = await task.list();
    expect(listed).toMatchObject({
      name: "Google",
      asks: expect.stringContaining("Google asks the captain itself"),
    });

    await task.call(
      "Google",
      "send_message",
      { to: ["lena@ortiz-studio.com"], subject: "Got it", body: "Thanks, Lena." },
      undefined,
      REASON,
    );
    expect(asksOf(world).map((ask) => ask.kind === "integration" && ask.action)).toEqual([
      "send_message",
    ]);
    expect(world.google.sent).toEqual([]);
  });

  it("refuses a call with no reason, whatever the action's rule, and runs nothing", async () => {
    const world = await signedIn();
    const answer = await world.integrations
      .forTask("task-1")
      .call("Google", "search_mail", { query: "invoice", max: 5 }, undefined, "  ");
    expect(answer.refused).toBe("invalid");
    expect(answer.text).toContain("--reason");
    expect(asksOf(world)).toEqual([]);
  });

  it("keeps the person's own Asks you on a read across a new store and its switch, and drops it on Always allowed", async () => {
    const world = await signedIn();
    const { integrations } = world;
    integrations.setRule("google", "search_mail", false, google(world).runsRevision);
    expect(ruleOf(world, "search_mail")).toBe("ask");
    const reopened = new IntegrationSettingsStore(world.dir);
    const ref = reopened.connections().google?.ref ?? "";
    expect(reopened.chosenAsks()).toEqual({ [ref]: ["search_mail"] });

    await integrations
      .forTask("task-1")
      .call("Google", "search_mail", { query: "invoice", max: 5 }, undefined, REASON);
    expect(asksOf(world).map((ask) => ask.kind === "integration" && ask.action)).toEqual([
      "search_mail",
    ]);

    // Its switch turned off and on again keeps the person's Asks you.
    integrations.configure("google", { actions: { search_mail: false } });
    integrations.configure("google", { actions: { search_mail: true } });
    expect(ruleOf(world, "search_mail")).toBe("ask");

    integrations.setRule("google", "search_mail", true, google(world).runsRevision);
    expect(ruleOf(world, "search_mail")).toBe("allow");
    expect(new IntegrationSettingsStore(world.dir).chosenAsks()).toEqual({});
  });

  it("keeps Asks you while Google's sign-in file cannot be read, and forgets it once Google is removed", async () => {
    const world = await signedIn();
    world.integrations.setRule("google", "search_mail", false, google(world).runsRevision);
    const file = join(world.dir, "google.json");
    const signIn = readFileSync(file, "utf8");
    writeFileSync(file, "{broken");
    expect(world.integrations.view().integrations).toEqual([]);
    writeFileSync(file, signIn);
    expect(ruleOf(world, "search_mail")).toBe("ask");

    await world.integrations.remove("google");
    expect(new IntegrationSettingsStore(world.dir).chosenAsks()).toEqual({});
  });

  it("asks before a read and a change when the record of Asks you choices cannot be read, and keeps them asking once it is written again", async () => {
    const world = await signedIn((dir) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "chosen-asks.json"), "{ not json");
    });
    expect(ruleOf(world, "search_mail")).toBe("ask");
    expect(ruleOf(world, "label_message")).toBe("ask");

    // Choosing Always allowed for one action rewrites the record and leaves the others asking.
    world.integrations.setRule("google", "search_mail", true, google(world).runsRevision);
    expect(ruleOf(world, "search_mail")).toBe("allow");
    expect(ruleOf(world, "label_message")).toBe("ask");
  });

  it("keeps an unsafe data reader's card before a Google read at Google asks", async () => {
    const world = await signedIn();
    world.google.deliver(ARRIVING);
    expect(ruleOf(world, "search_mail")).toBe("allow");
    world.readers.add("task-1");
    const answer = await world.integrations
      .forReader("task-1")
      .call("Google", "search_mail", { query: "invoice", max: 5 }, undefined, REASON);
    expect(answer.text).not.toContain("Invoice 2214");
    expect(asksOf(world).map((ask) => ask.kind === "integration" && ask.action)).toEqual([
      "search_mail",
    ]);
  });

  // INF-10853, the captain's yes to "a reader runs a Google read only when the
  // captain saved an explicit Always allowed grant for it": a read automation's
  // reader had run search_mail at Always allow until Google asks held it.
  it("runs an unsafe data reader's Google read the captain saved at Always allow, and keeps its card before a change and a read left at Google asks", async () => {
    const world = await signedIn();
    const id = world.google.deliver(ARRIVING);
    const labels = [...(world.google.mail.get(id)?.labelIds ?? [])];
    world.integrations.setRule("google", "search_mail", true, google(world).runsRevision);
    world.integrations.setRule("google", "label_message", true, google(world).runsRevision);
    world.readers.add("task-1");
    const reader = world.integrations.forReader("task-1");
    const shown = (await reader.show("Google")) as { actions: { name: string; rule: string }[] };
    const readerRule = (name: string) => shown.actions.find((action) => action.name === name)?.rule;
    expect(readerRule("search_mail")).toBe("allow");
    expect(readerRule("label_message")).toBe("ask");
    expect(readerRule("read_message")).toBe("ask");

    const read = await reader.call(
      "Google",
      "search_mail",
      { query: "invoice", max: 5 },
      undefined,
      REASON,
    );
    expect(read.refused).toBeUndefined();
    expect(read.text).toContain("Invoice 2214");
    expect(asksOf(world)).toEqual([]);

    await reader.call("Google", "read_message", { id }, undefined, REASON);
    await reader.call("Google", "label_message", { id, add: ["receipts"] }, undefined, REASON);
    const held = asksOf(world).map((ask) => (ask.kind === "integration" ? ask.action : ""));
    expect(held.sort()).toEqual(["label_message", "read_message"]);
    expect(world.google.mail.get(id)?.labelIds).toEqual(labels);
  });
});
