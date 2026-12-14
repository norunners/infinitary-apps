import {
  GOOGLE_CLIENTS_PAGE,
  GOOGLE_FOLLOW_UP_WAITS_MS,
  NOTICE_ACCEPTED,
} from "@shared/integrations";
import { fencedSpans } from "@shared/outsideData";
import { afterEach, describe, expect, it } from "vitest";
import { APPROVAL_CHOICES, approvalQuestion } from "../../../../../tests/helpers/googleMcpStandIn";
import { STAND_IN_PROJECT } from "../../../../../tests/helpers/googleStandIn";
import {
  type GoogleWorld,
  type GoogleWorldOptions,
  googleWorld,
} from "../../../../../tests/helpers/googleWorld";
import {
  allowIntegrationReads,
  askChanges,
} from "../../../../../tests/helpers/integrationApprovals";
import { DRIVE_SCOPE } from "./client";

/**
 * INF-7012's approved plan, piece 1: Gmail and Calendar go through Google's
 * own MCP servers for them. Google's question about a call goes to the
 * captain on a card with Google's own choices and is never answered by the
 * host; the row says so, with Google Cloud's page, when Google refuses a
 * client not marked for an AI-powered agent or a service is off, and keeps
 * its sign-in; a send keeps to a draft when Gmail's server lists no send.
 *
 * Google is the stand-in (`tests/helpers/googleStandIn.ts`, its MCP servers
 * in `tests/helpers/googleMcpStandIn.ts`), answering in the shapes and with
 * the choices Google's servers list.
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

type Fixture = GoogleWorld;
const fixture = (...args: GoogleWorldOptions) => googleWorld(cleanup, ...args);

async function signedIn(): Promise<Fixture> {
  const world = await fixture();
  await world.integrations.signIn("google", NOTICE_ACCEPTED);
  allowIntegrationReads(world.integrations);
  askChanges(world.integrations);
  return world;
}

/** An answer's JSON, read from the one span Gmail fences it in. */
function parsed(text: string) {
  const [span] = fencedSpans(text);
  if (!span) throw new Error(`Not fenced as data from outside: ${text.slice(0, 120)}`);
  return JSON.parse(span.words) as Record<string, unknown>;
}

describe("Google's MCP servers", () => {
  const asksOf = (world: Fixture) => world.tasks.get("task-1")?.delivery?.writeAsks ?? [];
  /** The new card's ask a send that Google stopped names in its outcome. */
  const askNamed = (why: string) => {
    const id = /\(ask (ia[0-9a-f]{12})\)/.exec(why)?.[1];
    if (!id) throw new Error(`No ask named in: ${why}`);
    return id;
  };
  const labelAsk = async (world: Fixture, id: string, add: string[]) => {
    const before = new Set(asksOf(world).map((ask) => ask.id));
    await world.integrations
      .forTask("task-1")
      .call("Google", "label_message", { id, add }, undefined, "To file the invoice.");
    const kept = asksOf(world).find((ask) => !before.has(ask.id));
    if (!kept) throw new Error("the label must have been kept as an ask");
    return kept.id;
  };

  it("puts Google's own question and choices to the captain, and runs the call only with the choice the captain picked", async () => {
    const world = await signedIn();
    const { google, integrations } = world;
    const id = google.deliver(ARRIVING);
    google.knobs.confirm.add("update_message_labels");

    // The captain's click on the label sends it; Google stops it to ask the person.
    const first = await integrations.sendAsk("task-1", await labelAsk(world, id, ["receipts"]));
    expect(first.outcome).toMatchObject({ kind: "refused" });
    const why = first.outcome.kind === "refused" ? first.outcome.why : "";
    expect(why).toContain("Google asked the captain to confirm it first, on a new card");
    // The new ask is a typed fact too, so the crewmate's notice can tell it to wait, not ask again.
    expect(first.outcome).toMatchObject({ confirming: askNamed(why) });
    expect(google.mail.get(id)?.labelIds).not.toContain("Label_3");
    expect(google.answers).toEqual([]);
    const question = asksOf(world).find((ask) => ask.id === askNamed(why));
    expect(question).toMatchObject({
      kind: "integration",
      action: "label_message",
      input: JSON.stringify({ id, add: ["receipts"] }),
      confirm: {
        message: "Change this message's labels?",
        // Google's question line, and the service the call went to, which the card names as asking.
        question: approvalQuestion("update_message_labels"),
        options: APPROVAL_CHOICES.map(([value, label]) => ({ value, label })),
        asker: "Gmail",
      },
    });
    // A question's ask offers no Allow for the rest of this task.
    expect(question).not.toHaveProperty("scope");

    // A pick that is none of Google's choices sends nothing to Google.
    const unknown = await integrations.sendAsk("task-1", askNamed(why), "once", "ALLOW_EVERYTHING");
    expect(unknown.outcome).toEqual({
      kind: "refused",
      why: "The captain picked none of Google's choices. Nothing ran.",
    });
    expect(google.answers).toEqual([]);

    // Allow once answers Google's question in the same call, and the label is made once.
    const asked = await integrations.sendAsk("task-1", await labelAsk(world, id, ["receipts"]));
    const allow = askNamed(asked.outcome.kind === "refused" ? asked.outcome.why : "");
    const allowed = await integrations.sendAsk("task-1", allow, "once", "ALLOW_ONCE");
    expect(allowed.outcome).toEqual({ kind: "ran" });
    expect(google.mail.get(id)?.labelIds).toContain("Label_3");
    expect(google.answers).toEqual([
      {
        tool: "update_message_labels",
        choice: "ALLOW_ONCE",
        state: expect.stringMatching(/^approval-update_message_labels-/),
      },
    ]);
    expect((await integrations.sendAsk("task-1", allow, "once", "ALLOW_ONCE")).ok).toBe(false);
    expect(google.answers).toHaveLength(1);

    // The captain's Deny is Google's refusal: nothing changes.
    const again = await integrations.sendAsk("task-1", await labelAsk(world, id, ["travel"]));
    const deny = askNamed(again.outcome.kind === "refused" ? again.outcome.why : "");
    const denied = await integrations.sendAsk("task-1", deny, "once", "DENY_ONCE");
    expect(denied.outcome).toMatchObject({ kind: "refused" });
    expect(denied.outcome.kind === "refused" ? denied.outcome.why : "").toContain(
      "UserDeniedAction",
    );
    expect(google.mail.get(id)?.labelIds).not.toContain("Label_7");
    expect(google.answers.map((answer) => answer.choice)).toEqual(["ALLOW_ONCE", "DENY_ONCE"]);
  });

  it("still puts Google's question to the captain after a send read Gmail's list of tools", async () => {
    const world = await signedIn();
    const { google, integrations } = world;
    const id = google.deliver(ARRIVING);
    await integrations
      .forTask("task-1")
      .call(
        "Google",
        "send_message",
        { to: ["lena@ortiz-studio.com"], subject: "Got it", body: "Thanks, Lena." },
        undefined,
        "To tell Lena it arrived.",
      );
    const send = asksOf(world).find(
      (ask) => ask.kind === "integration" && ask.action === "send_message",
    );
    expect((await integrations.sendAsk("task-1", send?.id ?? "")).outcome).toEqual({ kind: "ran" });
    expect(google.sent).toHaveLength(1);

    google.knobs.confirm.add("update_message_labels");
    const asked = await integrations.sendAsk("task-1", await labelAsk(world, id, ["receipts"]));
    const why = asked.outcome.kind === "refused" ? asked.outcome.why : "";
    expect(why).toContain("Google asked the captain to confirm it first, on a new card");
    expect(asksOf(world).find((ask) => ask.id === askNamed(why))).toMatchObject({
      action: "label_message",
      confirm: { message: "Change this message's labels?" },
    });
  });

  it("keeps Google's question for a call the captain always allows, and tells the crewmate it waits", async () => {
    const world = await signedIn();
    const { google, integrations } = world;
    const id = google.deliver(ARRIVING);
    google.knobs.confirm.add("update_message_labels");

    await integrations.sendAsk("task-1", await labelAsk(world, id, ["receipts"]), "always");
    const before = new Set(asksOf(world).map((ask) => ask.id));

    // Always allow runs the next label without a card, and Google stops it to ask.
    const call = await integrations
      .forTask("task-1")
      .call("Google", "label_message", { id, add: ["receipts"] }, undefined, "To file it.");
    expect(call.refused).toBe("refused");
    expect(call.text).toContain("Not run yet: Google asks the captain to confirm label_message");
    const kept = asksOf(world).filter((ask) => !before.has(ask.id));
    expect(kept).toEqual([
      expect.objectContaining({
        action: "label_message",
        confirm: expect.objectContaining({ message: "Change this message's labels?" }),
      }),
    ]);
    expect(call.text).toContain(`ask ${kept[0]?.id}`);
    expect(google.mail.get(id)?.labelIds).not.toContain("Label_3");
    expect(google.answers).toEqual([]);
  });

  // The captain's pick B on INF-7017's plan-mismatch card: "Look reads only which conversations
  // got mail; Google asks once, at the read".
  it("puts Google's question about reading a conversation a rule named to the captain, and reads it once allowed", async () => {
    const world = await signedIn();
    const { google, integrations } = world;
    const id = google.deliver(ARRIVING);
    const thread = google.mail.get(id)?.threadId ?? "";
    google.knobs.confirm.add("get_thread");

    const call = await integrations
      .forTask("task-1")
      .call("Google", "read_message", { thread }, undefined, "Read the mail the rule named.");
    expect(call.refused).toBe("refused");
    expect(call.text).toContain("Not run yet: Google asks the captain to confirm read_message");
    const [ask] = asksOf(world);
    expect(ask).toMatchObject({
      action: "read_message",
      input: JSON.stringify({ thread }),
      confirm: { message: "Read this conversation?" },
    });
    expect(google.answers).toEqual([]);

    const allowed = await integrations.sendAsk("task-1", ask?.id ?? "", "once", "ALLOW_ONCE");
    expect(allowed.outcome).toEqual({ kind: "ran" });
    expect(parsed(allowed.answer ?? "")).toMatchObject({ id, subject: ARRIVING.subject });
    expect(google.answers.map((answer) => [answer.tool, answer.choice])).toEqual([
      ["get_thread", "ALLOW_ONCE"],
    ]);
  });

  // INF-8374, from the captain's words: "i just clicked "allow" for "send a message" multiple
  // times but it kept asking me". INF-9048, from the captain's words: "why each gmail send_message
  // request had to ask me 3 times??": a reply names its subject, so the app reads no mail for it
  // and Gmail asks only about the send.
  it("sends a reply with its subject after one Allow once on Gmail's one question, reading no mail", async () => {
    const world = await signedIn();
    const { google, integrations } = world;
    const id = google.deliver(ARRIVING);
    google.knobs.confirm.add("get_message");
    google.knobs.confirm.add("send_message");
    await integrations.forTask("task-1").call(
      "Google",
      "send_message",
      {
        to: ["Lena Ortiz <lena@ortiz-studio.com>"],
        subject: `Re: ${ARRIVING.subject}`,
        body: "Paid today.",
        reply_to: id,
      },
      undefined,
      "Tell Lena the invoice is paid.",
    );
    const send = asksOf(world).find(
      (ask) => ask.kind === "integration" && ask.action === "send_message",
    );
    let sent = await integrations.sendAsk("task-1", send?.id ?? "");
    const questions: { tool: string; step?: string }[] = [];
    while (sent.outcome.kind === "refused" && sent.outcome.confirming && questions.length < 6) {
      const askId = sent.outcome.confirming;
      const confirm = asksOf(world).find((ask) => ask.id === askId);
      if (confirm?.kind !== "integration" || !confirm.confirm) throw new Error("no question kept");
      questions.push({
        tool: JSON.parse(confirm.confirm.state).tool,
        ...(confirm.confirm.step ? { step: confirm.confirm.step } : {}),
      });
      sent = await integrations.sendAsk("task-1", askId, "once", "ALLOW_ONCE");
    }

    expect(sent.outcome).toEqual({ kind: "ran" });
    expect(questions).toEqual([{ tool: "send_message" }]);
    expect(google.sent).toEqual([
      expect.objectContaining({
        to: ["lena@ortiz-studio.com"],
        subject: `Re: ${ARRIVING.subject}`,
        replyToMessageId: id,
      }),
    ]);
    expect(google.answers.map((answer) => `${answer.tool} ${answer.choice}`)).toEqual([
      "send_message ALLOW_ONCE",
    ]);
  });

  it("says on the row when Google refuses a client not marked for agents, keeps the sign-in, and renews no more until the captain checks again", async () => {
    const world = await fixture();
    const { google, integrations } = world;
    google.knobs.agentRefused = true;
    await integrations.signIn("google", NOTICE_ACCEPTED);
    allowIntegrationReads(integrations);
    await integrations.check("google");

    const row = () => integrations.view().integrations[0];
    expect(row()).toMatchObject({ health: "ok", client: { mcp: { refused: "agent" } } });
    // A run's own client is none of the person's, so the link opens their list of clients, as the
    // sign-in's account (INF-7536's plan, B2: Google's pages open as the account on the row).
    expect(row()?.client?.mcp).toEqual({
      refused: "agent",
      link: `${GOOGLE_CLIENTS_PAGE}?authuser=ada.park%40gmail.com`,
    });

    const renewals = () => google.tokens.filter((form) => form.grant_type === "refresh_token");
    const renewed = renewals().length;
    const refused = await integrations
      .forTask("task-1")
      .call("Google", "search_mail", { max: 1 }, undefined, "To find the invoice.");
    expect(refused.refused).toBeDefined();
    expect(refused.text).toContain('ticks "Use this client for an AI-powered agent"');
    expect(renewals()).toHaveLength(renewed);
    expect(row()?.health).toBe("ok");

    // The captain marks the client and presses Check now: the line goes.
    google.knobs.agentRefused = false;
    await integrations.check("google");
    expect(row()?.client).not.toHaveProperty("mcp");
    const found = await integrations
      .forTask("task-1")
      .call("Google", "search_mail", { max: 1 }, undefined, "To find the invoice.");
    expect(found.refused).toBeUndefined();
  });

  // INF-7536's plan, B1 and B2: one Google page turns on every service found off, in the project
  // Google named, opened as the sign-in's account.
  it("names the MCP service that is off on the row with one page that turns on every service off, as the sign-in's account", async () => {
    const world = await signedIn();
    const { google, integrations } = world;
    const row = () => integrations.view().integrations[0];
    google.knobs.off.add("calendar");

    const refused = await integrations
      .forTask("task-1")
      .call("Google", "list_calendars", {}, undefined, "To find the studio calendar.");
    expect(refused.refused).toBeDefined();
    expect(refused.text).toContain(
      "Google Calendar's MCP service is off in the captain's Google Cloud project.",
    );
    expect(row()).toMatchObject({ health: "ok" });
    expect(row()?.client?.mcp).toEqual({
      refused: "service",
      services: ["calendar"],
      off: ["calendar"],
      link: `https://console.cloud.google.com/flows/enableapi?apiid=calendarmcp.googleapis.com&project=${STAND_IN_PROJECT}&authuser=ada.park%40gmail.com`,
    });

    google.knobs.off.add("gmail");
    await integrations.check("google");
    expect(row()?.client?.mcp).toEqual({
      refused: "service",
      services: ["gmail", "calendar"],
      off: ["gmail", "calendar"],
      link: `https://console.cloud.google.com/flows/enableapi?apiid=gmailmcp.googleapis.com,calendarmcp.googleapis.com&project=${STAND_IN_PROJECT}&authuser=ada.park%40gmail.com`,
    });

    google.knobs.off.clear();
    await integrations.check("google");
    expect(row()?.client).not.toHaveProperty("mcp");
  });

  // INF-7536's plan, B1: a sign-in without Drive's permission has never asked Drive, Docs or Sheets,
  // so the page turns those on too and an older setup makes one trip to Google, not two.
  it("adds Drive, Docs and Sheets to the page for a sign-in without Drive, and names only what Google refused", async () => {
    const world = await fixture();
    const { google, integrations } = world;
    google.knobs.consent.grant = google.knobs.consent.grant.filter(
      (scope) => scope !== DRIVE_SCOPE,
    );
    await integrations.signIn("google", NOTICE_ACCEPTED);
    google.knobs.off.add("calendar");
    await integrations.check("google");
    expect(integrations.view().integrations[0]?.client).toMatchObject({
      withoutDrive: true,
      mcp: {
        refused: "service",
        off: ["calendar"],
        link: `https://console.cloud.google.com/flows/enableapi?apiid=calendarmcp.googleapis.com,drivemcp.googleapis.com,docsmcp.googleapis.com,sheetsmcp.googleapis.com&project=${STAND_IN_PROJECT}&authuser=ada.park%40gmail.com`,
      },
    });
  });

  // INF-7536's plan, B3: "what does this mean? it's unclear what i need to do": Google can take
  // minutes to apply Enable, so the binding asks again by itself until the row clears.
  it("asks a refused service again on the follow-up schedule and stops once Google turns it on", async () => {
    const { google, integrations, timers } = await signedIn();
    const row = () => integrations.view().integrations[0];
    google.knobs.off.add("calendar");
    await integrations.check("google");
    expect(row()?.client?.mcp).toMatchObject({ refused: "service", off: ["calendar"] });
    expect(timers.map((timer) => timer.ms)).toEqual([5_000]);

    // Still off at the first follow-up: the next one waits 15 seconds, and asks only Calendar.
    const asked = google.calls("gmail").length;
    timers[0]?.run();
    await expect.poll(() => timers.map((timer) => timer.ms)).toEqual([15_000]);
    expect(google.calls("gmail")).toHaveLength(asked);
    expect(row()?.client?.mcp).toMatchObject({ refused: "service", off: ["calendar"] });

    google.knobs.off.clear();
    timers[0]?.run();
    await expect.poll(() => row()?.client?.mcp).toBeUndefined();
    expect(timers).toEqual([]);
  });

  it("ends the follow-ups at the schedule's end, and on removal", async () => {
    const { google, integrations, timers } = await signedIn();
    google.knobs.off.add("calendar");
    await integrations.check("google");
    const waited: number[] = [];
    while (timers[0]) {
      const timer = timers[0];
      waited.push(timer.ms);
      timer.run();
      await expect.poll(() => timers[0] !== timer).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(waited).toEqual([5_000, 15_000, 30_000, 60_000, 120_000]);
    expect(waited).toEqual([...GOOGLE_FOLLOW_UP_WAITS_MS]);
    expect(integrations.view().integrations[0]?.client?.mcp).toMatchObject({ off: ["calendar"] });

    await integrations.check("google");
    expect(timers).toHaveLength(1);
    // The careful review's finding: two checks that overlap, such as the return check beside Check now, keep one
    // schedule, so the removal below ends every follow-up.
    await Promise.all([integrations.check("google"), integrations.check("google")]);
    expect(timers).toHaveLength(1);
    await integrations.remove("google");
    expect(timers).toEqual([]);
  });

  // INF-7536's plan, B4: the row never says signed in and then turns into the warning.
  it("answers a sign-in with Google's refusal already on the row", async () => {
    const world = await fixture();
    world.google.knobs.off.add("drive");
    await world.integrations.signIn("google", NOTICE_ACCEPTED);
    expect(world.integrations.view().integrations[0]?.client?.mcp).toMatchObject({
      refused: "service",
      off: ["drive"],
    });
  });

  it("keeps a send as a draft and says nothing was sent when Gmail's server offers no sending", async () => {
    const world = await fixture();
    const { google, integrations, tasks } = world;
    google.knobs.withoutSend = true;
    await integrations.signIn("google", NOTICE_ACCEPTED);
    allowIntegrationReads(integrations);

    await integrations.forTask("task-1").call(
      "Google",
      "send_message",
      {
        to: ["Lena Ortiz <lena@ortiz-studio.com>"],
        subject: "Paid: invoice 2214",
        body: "Sent the payment today.",
      },
      undefined,
      "To tell Lena it is paid.",
    );
    const send = tasks.get("task-1")?.delivery?.writeAsks?.[0];
    const sent = await integrations.sendAsk("task-1", send?.id ?? "");
    expect(sent.outcome).toEqual({ kind: "ran" });
    expect(parsed(sent.answer ?? "{}")).toMatchObject({
      sent: false,
      note: expect.stringContaining("nothing was sent"),
    });
    expect(google.sent).toEqual([]);
    expect(google.drafts).toEqual([
      {
        to: ["lena@ortiz-studio.com"],
        subject: "Paid: invoice 2214",
        body: "Sent the payment today.",
        threadId: expect.any(String),
      },
    ]);
    expect(google.calls("gmail").map((call) => call.tool)).not.toContain("send_message");
  });

  // INF-9048, the captain's answer "Always allow this tool: one question per send after one
  // click": Infinitary keeps each Always choice it sends to Gmail's question, Settings shows it
  // under the action, and signing out forgets it, since Gmail may ask again then.
  it("keeps the Always choice sent to Gmail's send question for Settings, and forgets it at sign-out", async () => {
    const world = await signedIn();
    const { google, integrations } = world;
    google.knobs.confirm.add("send_message");
    const sendOnce = async (subject: string) => {
      await integrations
        .forTask("task-1")
        .call(
          "Google",
          "send_message",
          { to: ["lena@ortiz-studio.com"], subject, body: "Sent the payment today." },
          undefined,
          "Tell Lena the invoice is paid.",
        );
      const send = asksOf(world).find(
        (ask) =>
          ask.kind === "integration" &&
          ask.action === "send_message" &&
          !ask.confirm &&
          ask.sentAt === undefined,
      );
      return integrations.sendAsk("task-1", send?.id ?? "");
    };
    const kept = () =>
      integrations
        .view()
        .integrations[0]?.actions.filter((action) => action.placeKept)
        .map((action) => ({ name: action.name, ...action.placeKept }));

    const asked = await sendOnce("Paid: invoice 2214");
    const askId = asked.outcome.kind === "refused" ? (asked.outcome.confirming ?? "") : "";
    const question = asksOf(world).find((ask) => ask.id === askId);
    // The card reads which call Gmail asks about to tell the send's own question from a step's.
    expect(question).toMatchObject({ confirm: { tool: "send_message", asker: "Gmail" } });
    expect(kept()).toEqual([]);

    const sent = await integrations.sendAsk("task-1", askId, "once", "ALLOW_TOOL_ALWAYS");
    expect(sent.outcome).toEqual({ kind: "ran" });
    expect(kept()).toEqual([
      {
        name: "send_message",
        asker: "Gmail",
        label: "Always allow this tool",
        at: world.clock.now,
      },
    ]);
    // Gmail keeps it: the next send runs after Infinitary's own click, with no question of Gmail's.
    expect((await sendOnce("Paid: invoice 2215")).outcome).toEqual({ kind: "ran" });
    expect(google.sent.map((message) => message.subject)).toEqual([
      "Paid: invoice 2214",
      "Paid: invoice 2215",
    ]);

    await integrations.remove("google");
    await integrations.signIn("google", NOTICE_ACCEPTED);
    expect(kept()).toEqual([]);
  });
});
