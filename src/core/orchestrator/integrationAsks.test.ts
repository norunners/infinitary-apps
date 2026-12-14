/**
 * The first mate's integration approval card as `IntegrationAsks` holds
 * it (docs/integrations.md).
 * Each case drives a real CrewSupervisor through the crew harness
 * (tests/helpers/crewHarness.ts) and reads what it answers, the cards and the record.
 */
import {
  cardReaderAsksTitle,
  cardReaderCallsLead,
  cardReaderCallsPagesTitle,
  cardReaderPagesLead,
  cardReaderPagesTitle,
  cardReaderWritesLead,
  integrationsConfirmKeeps,
  integrationsConfirmNothingAsks,
  integrationsConfirmNotNow,
  integrationsConfirmSendAsks,
  integrationsConfirmStepLine,
  integrationsConfirmStepTitle,
  integrationsConfirmTitle,
  integrationsConfirmWhyCrewmate,
} from "@shared/i18n/messages.generated";
import { INTEGRATION_APPROVAL_WORDS, integrationApprovalsTitle } from "@shared/integrations";
import {
  type ForgeWriteAsk,
  type IntegrationAsk,
  type WebReadAsk,
  WRITE_ASK_CAP,
} from "@shared/writeAsk";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { CardStore } from "../storage/cardStore";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";
import { TaskService } from "../tasks/taskService";
import { CardChoiceUnavailableError } from "./cardActions";
import { escapeCardText } from "./cardText";
import { WRITE_ANSWERED_LEAD } from "./deliveryWakes";
import type { WriteAskSent } from "./githubGateway";
import { integrationAheadCard } from "./integrationAheadCard";
import { integrationApprovalCard } from "./integrationApprovalCard";
import { renderWake } from "./wakes";

fakeCrewTimersEachTest();

// INF-1108: the first mate's held integration call waits on the app's own
// card, whose row the host files, and its outcome wakes the first mate once.
// The captain's q1: "Yes, like any action, but its card highlights Only this
// time, so Always allow takes a deliberate click".
describe("the first mate's integration approval card (INF-1108)", () => {
  function heldCall(id: string): IntegrationAsk {
    return {
      id,
      kind: "integration",
      by: "firstmate",
      integration: "mcp-notes",
      connection: "mcp-notes#1",
      place: "Notes",
      action: "add_note",
      label: "Add a note",
      description: "Adds a note to the end of the list.",
      effect: "changes",
      reason: "The captain asked me to remember the library books.",
      signature: "add_note:changes",
      input: JSON.stringify({ text: "Return the library books by Friday" }),
      at: Date.now(),
    };
  }

  function firstmateSetup() {
    const sent: { rowId: string; askId: string | null; choice: string }[] = [];
    const harness = setup(fakeCrewmate(), {
      sendTakenIntegrationAsk: async (rowId, taken, choice) => {
        sent.push({ rowId, askId: "ask" in taken ? taken.ask.id : null, choice });
        if (!("ask" in taken))
          return {
            ok: false,
            call: "",
            place: "",
            outcome: { kind: "refused", why: taken.refused },
          };
        return choice === "deny"
          ? {
              ok: false,
              ask: taken.ask,
              call: "add_note",
              place: "Notes",
              outcome: { kind: "refused", why: "The captain chose Not now. Nothing ran." },
            }
          : {
              ok: true,
              ask: taken.ask,
              call: "add_note",
              place: "Notes",
              outcome: { kind: "ran" },
              answer: "1. Return the library books by Friday",
            };
      },
    });
    // The real agent's notifyOp is the inbox's deduped wake path.
    harness.supervisor.setFirstmateHooks({
      notifyOp: (wake, origin, ref) => {
        harness.inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref);
      },
      retryConverse: vi.fn(),
    });
    const wakes = () =>
      harness.inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .map((row) => renderWake(row))
        .filter((text) => text.includes(WRITE_ANSWERED_LEAD) || text.includes("sent nothing"));
    return { ...harness, sent, wakes };
  }

  it("keeps the call on the card's own row, runs it once on the click, and wakes the first mate once", async () => {
    const { supervisor, tasks, sent, wakes } = firstmateSetup();
    const ask = heldCall("ia0000000001");
    const cardId = supervisor.integrationAsks.askIntegrationForFirstmate(ask);
    const card = supervisor.cards.snapshot().find((shown) => shown.id === cardId);
    expect(card).toMatchObject({ author: "host", title: "Allow Add a note on Notes?" });
    expect(card?.taskId).toBeUndefined();
    expect(card?.body).toContain("Your first mate wants to use this action.");
    expect(card?.body).toContain(ask.reason);
    expect(card?.actions.find((action) => action.default)?.label).toBe(
      INTEGRATION_APPROVAL_WORDS.once,
    );
    const row = tasks.capture.openCardTaskFor(cardId);
    expect(row?.delivery?.writeAsks).toEqual([expect.objectContaining({ id: ask.id })]);

    supervisor.cardActions.act(cardId, "once");
    await tick();
    expect(sent).toEqual([{ rowId: row?.id, askId: ask.id, choice: "once" }]);
    expect(tasks.get(row?.id ?? "")?.delivery?.writeAsks?.[0]?.sentAt).toEqual(expect.any(Number));
    expect(wakes()).toHaveLength(1);
    expect(wakes()[0]).toContain(
      `${WRITE_ANSWERED_LEAD} ${ask.id} (add_note) to Notes, once, and it ran.`,
    );
    expect(wakes()[0]).toContain("1. Return the library books by Friday");

    supervisor.cardActions.act(cardId, "once");
    supervisor.close(cardId);
    await tick();
    expect(sent).toHaveLength(1);
    expect(wakes()).toHaveLength(1);
  });

  it("INF-1879: putting consent away waits; only Not now refuses it", async () => {
    const { supervisor, tasks, sent, wakes } = firstmateSetup();
    const ask = heldCall("ia0000000002");
    const cardId = supervisor.integrationAsks.askIntegrationForFirstmate(ask);
    const row = tasks.capture.openCardTaskFor(cardId);
    supervisor.close(cardId);
    await tick();
    expect(sent).toEqual([]);
    expect(wakes()).toEqual([]);
    expect(tasks.get(row!.id)?.status).toBe("open");
    supervisor.cardActions.act(cardId, "deny");
    await tick();
    expect(sent).toEqual([{ rowId: row?.id, askId: ask.id, choice: "deny" }]);
    expect(wakes()).toHaveLength(1);
    supervisor.cardActions.act(cardId, "once");
    expect(sent).toHaveLength(1);
  });
});

// INF-2993: Allow for this task is a crewmate's choice only; the first
// mate's and a panel's cards keep their three buttons, and Only this time
// stays the default for a change. INF-7339 piece 1, the captain's pick
// "Answer in the footer": the card names the project and the request in
// plain words, folds the exact call, and says beside each yes how far it
// reaches, with one quiet line for what still asks.
describe("the approval card's Allow for this task (INF-2993, INF-7339)", () => {
  const scope = {
    key: "changes /repos/octo/queue-proof-4ca5",
    words: "adds and changes in octo/queue-proof-4ca5",
    forge: {
      size: "changes" as const,
      project: "octo/queue-proof-4ca5",
      path: "contents/total.txt",
      removes: false,
    },
  };
  const ask: IntegrationAsk = {
    id: "total",
    kind: "integration",
    integration: "github",
    connection: "c-github",
    place: "GitHub",
    action: "write",
    label: "Change something on GitHub",
    description: "POST, PATCH, PUT or DELETE one path through the captain's GitHub sign-in.",
    effect: "changes",
    reason: "Write the total the task asks for.",
    signature: '["POST, PATCH, PUT or DELETE one path","changes"]',
    input: JSON.stringify({
      method: "PUT",
      path: "/repos/octo/queue-proof-4ca5/contents/total.txt",
    }),
    scope,
    at: 1,
  };
  const task = { id: "task-1", title: "Write the total" };
  const labels = (card: ReturnType<typeof integrationApprovalCard>) =>
    (card.actions ?? []).map((action) => `${action.label}${action.default ? " (default)" : ""}`);
  /** The card's body with its fold of the whole request taken out. */
  const open = (body: string) => body.replace(/<details[\s\S]*?<\/details>/, "");

  it("offers it on a crewmate's card that names its place, with each yes's reach beside it", () => {
    const card = integrationApprovalCard(ask, task);
    expect(labels(card)).toEqual([
      INTEGRATION_APPROVAL_WORDS.deny,
      `${INTEGRATION_APPROVAL_WORDS.once} (default)`,
      INTEGRATION_APPROVAL_WORDS.always,
      INTEGRATION_APPROVAL_WORDS.task,
    ]);
    expect(card.title).toBe("Allow a change on GitHub?");
    const body = card.body ?? "";
    expect(body).toContain(
      '<dt>Project</dt><dd><span class="inf-mono">octo/queue-proof-4ca5</span></dd>',
    );
    expect(body).toContain(
      '<dt>Request</dt><dd>Add or change <span class="inf-mono">contents/total.txt</span>',
    );
    expect(body).toContain("<dt>Crewmate’s reason</dt><dd>Write the total the task asks for.</dd>");
    expect(body).toContain(
      '<dl class="inf-asks-buttons" data-inf-ask-reach><dt>Only this time</dt><dd>This one request</dd><dt>Allow for this task</dt><dd>Any add or change in this project</dd><dt>Always allow</dt><dd>Every use of this action, from any task, until removed in Settings</dd></dl>',
    );
    expect(body).toContain(
      '<p class="inf-grants-note" data-inf-ask-still>Deleting anything in it still asks. ',
    );
    // The method and the exact call show only once the fold opens.
    expect(body).toMatch(
      /<details class="inf-grants-more" data-inf-ask-whole><summary>The whole request<\/summary>[\s\S]*PUT/,
    );
    expect(open(body)).not.toContain("PUT");
    expect(open(body)).not.toContain("/repos/");
  });

  it("titles a removal apart and says that adds and changes still ask", () => {
    const card = integrationApprovalCard(
      {
        ...ask,
        input: JSON.stringify({
          method: "DELETE",
          path: "/repos/octo/queue-proof-4ca5/contents/total.txt",
        }),
        scope: {
          key: "removals /repos/octo/queue-proof-4ca5",
          words: "removals in octo/queue-proof-4ca5",
          forge: { ...scope.forge, size: "removals", removes: true },
        },
      },
      task,
    );
    expect(card.title).toBe("Allow a removal on GitHub?");
    expect(card.body).toContain('Remove <span class="inf-mono">contents/total.txt</span>');
    expect(card.body).toContain("<dt>Allow for this task</dt><dd>Any removal in this project</dd>");
    expect(card.body).toContain("Adding or changing anything in it still asks.");
  });

  it("names a change to the project itself without a path, and leaves anything else asking", () => {
    const card = integrationApprovalCard(
      {
        ...ask,
        input: JSON.stringify({ method: "PATCH", path: "/repos/octo/queue-proof-4ca5" }),
        scope: {
          key: "project PATCH /repos/octo/queue-proof-4ca5",
          words: "PATCH requests to octo/queue-proof-4ca5 itself",
          forge: { ...scope.forge, size: "project", path: "" },
        },
      },
      task,
    );
    expect(card.body).toContain("<dt>Request</dt><dd>Change the project’s own settings");
    expect(card.body).toContain(
      "<dt>Allow for this task</dt><dd>The same kind of request to the project itself</dd>",
    );
    expect(card.body).toContain("Anything else still asks.");
  });

  it("shows a path the crewmate gave as written, escaped around the catalog's own words", () => {
    for (const [path, shown] of [
      ["contents/<b>.txt", "contents/&lt;b&gt;.txt"],
      ["contents/a$$b$&$'.txt", "contents/a$$b$&amp;$'.txt"],
    ] as const) {
      const card = integrationApprovalCard(
        { ...ask, scope: { ...scope, forge: { ...scope.forge, path } } },
        task,
      );
      expect(card.body).toContain(`Add or change <span class="inf-mono">${shown}</span>`);
    }
  });

  // INF-7339 review: a scope off a forge names its place on the task's line;
  // only the whole action's own words say every use.
  it("names a scope off a forge on the task's line, and the whole action only by its own words", () => {
    const docs = { ...ask, integration: "google", place: "Google", action: "create_document" };
    const line = (scoped: IntegrationAsk["scope"]) =>
      /<dt>Allow for this task<\/dt><dd>([^<]*)<\/dd>/.exec(
        integrationApprovalCard({ ...docs, scope: scoped }, task).body ?? "",
      )?.[1];
    expect(line({ key: "", words: "new documents in My Drive" })).toBe(
      "This action for new documents in My Drive",
    );
    expect(line({ key: "", words: "any input" })).toBe("Every use of this action");
    expect(
      line({ key: "primary", words: "events in the primary calendar, notifying nobody" }),
    ).toBe("This action for events in the primary calendar, notifying nobody");
  });

  it("keeps three buttons for an ask with no place, the first mate's and a panel's", () => {
    const { scope: _none, ...unscoped } = ask;
    for (const card of [
      integrationApprovalCard(unscoped, task),
      integrationApprovalCard({ ...ask, by: "firstmate" }),
      integrationApprovalCard({
        ...ask,
        by: "panel",
        panel: { key: "workspace:board", title: "Board" },
      }),
    ]) {
      expect(labels(card)).toHaveLength(3);
      expect(card.body).not.toContain(INTEGRATION_APPROVAL_WORDS.task);
    }
  });
});

// INF-7339 piece 2, the captain's pick "The same place only; the whole action
// stays a Settings choice": Always allow keeps the ask's place where it may,
// and a removal or the project itself offers no lasting yes.
describe("the approval card's Always allow here (INF-7339 piece 2)", () => {
  const scope = {
    key: "changes /repos/octo/meterlab",
    words: "adds and changes in octo/meterlab",
    forge: {
      size: "changes" as const,
      project: "octo/meterlab",
      path: "contents/readings.csv",
      removes: false,
    },
  };
  const ask: IntegrationAsk = {
    id: "readings",
    kind: "integration",
    integration: "github",
    connection: "c-github",
    place: "GitHub",
    action: "write",
    label: "Change something on GitHub",
    description: "POST, PATCH, PUT or DELETE one path through the captain's GitHub sign-in.",
    effect: "changes",
    reason: "Publish the meter readings the task asks for.",
    signature: '["POST, PATCH, PUT or DELETE one path","changes"]',
    input: JSON.stringify({ method: "PUT", path: "/repos/octo/meterlab/contents/readings.csv" }),
    scope,
    always: "place",
    at: 1,
  };
  const removal: IntegrationAsk = {
    ...ask,
    input: JSON.stringify({ method: "DELETE", path: "/repos/octo/meterlab/contents/readings.csv" }),
    scope: {
      key: "removals /repos/octo/meterlab",
      words: "removals in octo/meterlab",
      forge: { ...scope.forge, size: "removals", removes: true },
    },
    always: "none",
  };
  const task = { id: "task-1", title: "Publish the readings" };
  const labels = (card: ReturnType<typeof integrationApprovalCard>) =>
    (card.actions ?? []).map((action) => `${action.id}: ${action.label}`);
  const reach = (card: ReturnType<typeof integrationApprovalCard>) =>
    /<dl class="inf-asks-buttons" data-inf-ask-reach>(.*?)<\/dl>/.exec(card.body ?? "")?.[1];

  it("labels a change's Always allow for its place, beside the task's yes", () => {
    const card = integrationApprovalCard(ask, task);
    expect(labels(card)).toEqual([
      "deny: Not now",
      "once: Only this time",
      "always: Always allow here",
      "task: Allow for this task",
    ]);
    expect(reach(card)).toBe(
      "<dt>Only this time</dt><dd>This one request</dd><dt>Allow for this task</dt><dd>Any add or change in this project</dd><dt>Always allow here</dt><dd>The same, from any task, until removed in Settings</dd>",
    );
  });

  it("offers a removal no Always allow, on the crewmate's card and the first mate's", () => {
    const crewmate = integrationApprovalCard(removal, task);
    expect(labels(crewmate)).toEqual([
      "deny: Not now",
      "once: Only this time",
      "task: Allow for this task",
    ]);
    expect(crewmate.body).not.toContain("Always allow");
    const firstmate = integrationApprovalCard({ ...removal, by: "firstmate" });
    expect(labels(firstmate)).toEqual(["deny: Not now", "once: Only this time"]);
    expect(firstmate.body).not.toContain("Always allow");
  });

  it("names the place on the first mate's and a panel's card, which offer no task yes", () => {
    for (const card of [
      integrationApprovalCard({ ...ask, by: "firstmate" }),
      integrationApprovalCard({
        ...ask,
        by: "panel",
        panel: { key: "workspace:meter-board", title: "Meter board" },
      }),
    ]) {
      expect(labels(card)).toEqual([
        "deny: Not now",
        "once: Only this time",
        "always: Always allow here",
      ]);
      expect(reach(card)).toBe(
        "<dt>Always allow here</dt><dd>Any add or change in octo/meterlab, from any task, until removed in Settings</dd>",
      );
    }
  });

  it("keeps the whole action's Always allow for an ask kept before, and for a read", () => {
    const { always: _place, ...older } = ask;
    expect(labels(integrationApprovalCard(older, task))).toContain("always: Always allow");
    expect(reach(integrationApprovalCard(older, task))).toContain(
      "<dt>Always allow</dt><dd>Every use of this action, from any task, until removed in Settings</dd>",
    );
    // The service sends a read's ask without `always`: its Always allow keeps the whole action.
    const read: IntegrationAsk = {
      ...older,
      action: "read",
      label: "Read from GitHub",
      effect: "reads",
      input: JSON.stringify({ method: "GET", path: "/repos/octo/meterlab/contents" }),
      scope: { key: "GET /repos/octo/meterlab", words: "GET requests to octo/meterlab" },
    };
    for (const card of [
      integrationApprovalCard(read, task),
      integrationApprovalCard({ ...read, by: "firstmate" }),
    ]) {
      expect(labels(card)).toContain("always: Always allow");
      expect(labels(card)).not.toContain("always: Always allow here");
    }
  });

  it("offers Always allow here on a folded card only when every row keeps a place", () => {
    const second: IntegrationAsk = {
      ...ask,
      id: "pulls",
      input: JSON.stringify({ method: "POST", path: "/repos/octo/meterlab/pulls" }),
      scope: { ...scope, forge: { ...scope.forge, path: "pulls" } },
      at: 2,
    };
    expect(labels(integrationApprovalCard([ask, second], task))).toEqual([
      "deny: Not now",
      "once: Only this time",
      "always: Always allow here",
      "task: Allow for this task",
    ]);
    expect(labels(integrationApprovalCard([ask, removal], task))).toEqual([
      "deny: Not now",
      "once: Only this time",
      "task: Allow for this task",
    ]);
  });
});

// INF-2993 piece 2, the captain's pick "Every ask that arrives while the card
// waits": a crewmate's asks to one connection share its waiting card.
// INF-7712's approved plan, part 5: "A ninth waits in a fold and shows after
// an answer."
describe("a crewmate's asks folded into one waiting card (INF-2993 piece 2)", () => {
  const ask = (n: number): IntegrationAsk => ({
    id: `pr-${n}`,
    kind: "integration",
    integration: "github",
    connection: "c-github",
    place: "GitHub",
    action: "write",
    label: "Change something on GitHub",
    description: "POST, PATCH, PUT or DELETE one path through the captain's GitHub sign-in.",
    effect: "changes",
    reason: `Open throwaway pull request ${n} for the approved live run of the queue.`,
    signature: '["POST, PATCH, PUT or DELETE one path","changes"]',
    input: JSON.stringify({ method: "POST", path: "/repos/octo/queue-proof-4ca5/pulls" }),
    scope: {
      key: "changes /repos/octo/queue-proof-4ca5",
      words: "adds and changes in octo/queue-proof-4ca5",
      forge: { size: "changes", project: "octo/queue-proof-4ca5", path: "pulls", removes: false },
    },
    at: n,
  });

  // INF-7339's card spec: "A card that groups several asks keeps its ticked
  // rows, and takes the same choices and the same muted line."
  it("names under its rows what the task's yes leaves asking", () => {
    const task = { id: "task-1", title: "Prove the queue" };
    // Its first sentence; the next, on what a decision model may run, is owned below.
    const still = (listed: IntegrationAsk[]) =>
      /<p class="inf-grants-note" data-inf-ask-still>([^.<]*\.)/.exec(
        integrationApprovalCard(listed, task).body ?? "",
      )?.[1];
    expect(still([ask(1), ask(2)])).toBe("Deleting anything in it still asks.");
    const removal: IntegrationAsk = {
      ...ask(3),
      input: JSON.stringify({
        method: "DELETE",
        path: "/repos/octo/queue-proof-4ca5/git/refs/heads/x",
      }),
      scope: {
        key: "removals /repos/octo/queue-proof-4ca5",
        words: "removals in octo/queue-proof-4ca5",
        forge: {
          size: "removals",
          project: "octo/queue-proof-4ca5",
          path: "git/refs/heads/x",
          removes: true,
        },
      },
    };
    expect(still([ask(1), removal])).toBe("Anything else still asks.");
  });

  // INF-7339 piece 6, review findings scope-of-approval-copy and
  // pending-card-screening-copy: a forge's card says a decision model may run
  // an add or change that belongs to the job while Screen approval requests is
  // on, in words that stay true while the card waits and the switch changes.
  it("qualifies what still asks on every forge card, naming the switch it depends on", () => {
    const task = { id: "task-1", title: "Prove the queue" };
    const still = (card: { body?: string }) =>
      /<p class="inf-grants-note" data-inf-ask-still>([^<]*)<\/p>/.exec(card.body ?? "")?.[1];
    const screened =
      "With Screen approval requests on, a decision model may also run an add or change in another project when it plainly belongs to a job you allowed this task.";
    expect(still(integrationApprovalCard(ask(1), task))).toBe(
      `Deleting anything in it still asks. ${screened}`,
    );
    expect(still(integrationApprovalCard([ask(1), ask(2)], task))).toBe(
      `Deleting anything in it still asks. ${screened}`,
    );
    expect(
      still(integrationAheadCard([{ ...ask(1), ahead: { signature: "s", request: 1 } }], task)),
    ).toBe(
      `Your yes covers the ticked lines until this task closes. Anything else still asks. ${screened}`,
    );
  });

  it("keeps a ninth waiting ask on a card of its own behind the fold, and brings that card up before the click's writes finish", async () => {
    const crewmate = fakeCrewmate();
    const sent: string[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const h = setup(crewmate, {
      sendTakenIntegrationAsk: async (_taskId, taken) => {
        if (!("ask" in taken))
          return {
            ok: false,
            call: "",
            place: "",
            outcome: { kind: "refused", why: taken.refused },
          };
        await held;
        sent.push(taken.ask.id);
        return {
          ok: true,
          ask: taken.ask,
          call: "write",
          place: "GitHub",
          outcome: { kind: "ran" },
        };
      },
    });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Ship the queue's GitHub part",
      intent: intentOf("ship the queue's GitHub part"),
    });
    await tick();
    // Every ask arrives in the same millisecond, so only arrival orders them.
    const arrive = (n: number) => {
      const kept = { ...ask(n), at: 1 };
      h.tasks.delivery.keepWriteAsk(taskId, kept);
      return h.supervisor.integrationAsks.askIntegration(taskId, kept);
    };
    for (let n = 1; n <= WRITE_ASK_CAP; n++) arrive(n);
    await endTurn(crewmate, taskId, "The pull requests wait on the captain's click.");
    const prompts = crewmate.promptCalls.length;
    const card = () => h.supervisor.cards.get("integration-ask-pr-1");
    const rows = (id: string) =>
      [...(h.supervisor.cards.get(id)?.body ?? "").matchAll(/data-inf-ask-row="([^"]+)"/g)].map(
        (match) => match[1],
      );
    const firstPage = Array.from({ length: WRITE_ASK_CAP }, (_, n) => `pr-${n + 1}`);
    const ninth = `pr-${WRITE_ASK_CAP + 1}`;
    const keptCard = (id: string) =>
      h.tasks.get(taskId)?.delivery?.writeAsks?.find((kept) => kept.id === id)?.card;

    expect(arrive(WRITE_ASK_CAP + 1)).toBe(true);
    await tick();

    expect(card()?.title).toBe(integrationApprovalsTitle(WRITE_ASK_CAP, "GitHub"));
    expect(rows("integration-ask-pr-1")).toEqual(firstPage);
    expect(card()?.body).toContain('data-inf-asks-more="1"');
    // The ninth names its own card, so no click on the first card covers it.
    expect(keptCard(ninth)).toBe(`integration-ask-${ninth}`);
    expect(h.supervisor.cards.get(`integration-ask-${ninth}`)).toBeUndefined();
    expect(crewmate.promptCalls.slice(prompts).join("\n")).not.toContain("ask pr-1");

    h.supervisor.cardActions.act(
      "integration-ask-pr-1",
      "once",
      "chrome",
      { answers: [] },
      {
        id: "gesture-0001",
        offerId: h.supervisor.cards.get("integration-ask-pr-1")?.offerId,
      },
    );
    await tick();

    expect(sent).toEqual([]);
    expect(h.supervisor.cards.get(`integration-ask-${ninth}`)?.body).toContain(
      `throwaway pull request ${WRITE_ASK_CAP + 1} for`,
    );
    expect(arrive(WRITE_ASK_CAP + 2)).toBe(true);
    await tick();
    expect(rows(`integration-ask-${ninth}`)).toEqual([ninth, `pr-${WRITE_ASK_CAP + 2}`]);
    expect(h.supervisor.cards.get(`integration-ask-pr-${WRITE_ASK_CAP + 2}`)).toBeUndefined();

    release();
    await tick();
    await tick();
    expect(sent).toEqual(firstPage);
    expect(rows(`integration-ask-${ninth}`)).toEqual([ninth, `pr-${WRITE_ASK_CAP + 2}`]);
  });

  async function nineWaiting() {
    const crewmate = fakeCrewmate();
    const sent: string[] = [];
    const h = setup(crewmate, {
      sendTakenIntegrationAsk: async (_taskId, taken) => {
        if ("ask" in taken) sent.push(taken.ask.id);
        return "ask" in taken
          ? { ok: true, ask: taken.ask, call: "write", place: "GitHub", outcome: { kind: "ran" } }
          : { ok: false, call: "", place: "", outcome: { kind: "refused", why: taken.refused } };
      },
    });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Ship the queue's GitHub part",
      intent: intentOf("ship the queue's GitHub part"),
    });
    await tick();
    const arrive = (n: number) => {
      h.tasks.delivery.keepWriteAsk(taskId, ask(n));
      return h.supervisor.integrationAsks.askIntegration(taskId, ask(n));
    };
    for (let n = 1; n <= WRITE_ASK_CAP + 1; n++) arrive(n);
    await tick();
    const rows = (cards: { get: (id: string) => { body: string } | undefined }, id: string) =>
      [...(cards.get(id)?.body ?? "").matchAll(/data-inf-ask-row="([^"]+)"/g)].map(
        (match) => match[1],
      );
    return { h, crewmate, sent, taskId, arrive, rows, ninth: `pr-${WRITE_ASK_CAP + 1}` };
  }

  it("brings the waiting card up at start when the app stopped after a click took the card before it", async () => {
    const { h, sent, taskId, ninth } = await nineWaiting();
    // The click's take committed, then the app stopped before the next card came up.
    for (let n = 1; n <= WRITE_ASK_CAP; n++) h.tasks.delivery.takeWriteAsk(taskId, `pr-${n}`);
    h.supervisor.cards.takeDown("integration-ask-pr-1", "answered");
    expect(h.cardStore.get(`integration-ask-${ninth}`)).toBeUndefined();

    const replayed: string[] = [];
    const restarted = reboot(
      { paths: h.paths, db: h.db, workspace: h.workspace },
      async () => fakeCrewmate(),
      {
        sendTakenIntegrationAsk: async (_taskId, taken) => {
          replayed.push("ask" in taken ? taken.ask.id : "refused");
          return { ok: false, call: "", place: "", outcome: { kind: "refused", why: "unused" } };
        },
      },
    );
    restarted.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
    await tick();

    const card = restarted.cards.get(`integration-ask-${ninth}`);
    expect(card?.body).toContain(`throwaway pull request ${WRITE_ASK_CAP + 1} for`);
    expect(card?.body).not.toContain("data-inf-asks-more");
    expect(restarted.cards.get("integration-ask-pr-1")).toBeUndefined();
    expect(sent).toEqual([]);
    expect(replayed).toEqual([]);
    await restarted.disposeAll();
  });

  it("refuses a click on a one-row card no ask names any more, rather than taking its button's ask", async () => {
    const { h, sent, taskId, ninth } = await nineWaiting();
    for (let n = 1; n <= WRITE_ASK_CAP; n++) h.tasks.delivery.takeWriteAsk(taskId, `pr-${n}`);
    h.supervisor.cards.takeDown("integration-ask-pr-1", "answered");
    h.supervisor.integrationAsks.showWaiting(taskId);
    await tick();
    expect(h.supervisor.cards.get(`integration-ask-${ninth}`)).toBeDefined();
    // The ninth now names another card, as a stop before its old card was drawn again leaves it.
    h.tasks.delivery.listWriteAsk(taskId, ninth, "integration-ask-elsewhere");

    expect(() =>
      h.supervisor.cardActions.act(`integration-ask-${ninth}`, "once", "chrome", undefined, {
        id: "gesture-0001",
        offerId: h.supervisor.cards.get(`integration-ask-${ninth}`)?.offerId,
      }),
    ).toThrow(CardChoiceUnavailableError);
    await tick();

    expect(sent).toEqual([]);
    expect(
      h.tasks.get(taskId)?.delivery?.writeAsks?.find((one) => one.id === ninth)?.sentAt,
    ).toBeUndefined();
  });

  it("names a card at start for an ask the app kept before it stopped, and shows it there", async () => {
    const { h, taskId, ninth } = await nineWaiting();
    // Kept, then the app stopped before the ask named its card.
    h.tasks.delivery.keepWriteAsk(taskId, ask(WRITE_ASK_CAP + 2));
    h.supervisor.cards.takeDown("integration-ask-pr-1", "answered");
    for (let n = 1; n <= WRITE_ASK_CAP; n++) h.tasks.delivery.takeWriteAsk(taskId, `pr-${n}`);

    const restarted = reboot({ paths: h.paths, db: h.db, workspace: h.workspace }, async () =>
      fakeCrewmate(),
    );
    restarted.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
    await tick();

    const body = restarted.cards.get(`integration-ask-${ninth}`)?.body ?? "";
    expect([...body.matchAll(/data-inf-ask-row="([^"]+)"/g)].map((m) => m[1])).toEqual([
      ninth,
      `pr-${WRITE_ASK_CAP + 2}`,
    ]);
    await restarted.disposeAll();
  });

  it("brings the next card up once its crewmate withdraws the card before it, whose asks never run", async () => {
    const { h, sent, taskId, arrive, rows, ninth } = await nineWaiting();

    h.supervisor.closeCard("integration-ask-pr-1", { kind: "crewmate", taskId }, "Not needed.");
    await tick();

    const alone = h.supervisor.cards.get(`integration-ask-${ninth}`)?.body;
    expect(alone).toContain(`throwaway pull request ${WRITE_ASK_CAP + 1} for`);
    expect(alone).not.toContain("data-inf-asks-more");
    expect(arrive(WRITE_ASK_CAP + 2)).toBe(true);
    await tick();
    expect(rows(h.supervisor.cards, `integration-ask-${ninth}`)).toEqual([
      ninth,
      `pr-${WRITE_ASK_CAP + 2}`,
    ]);
    expect(h.supervisor.cards.get("integration-ask-pr-1")).toBeUndefined();

    h.supervisor.cardActions.act(
      `integration-ask-${ninth}`,
      "once",
      "chrome",
      { answers: [] },
      {
        id: "gesture-0001",
        offerId: h.supervisor.cards.get(`integration-ask-${ninth}`)?.offerId,
      },
    );
    await tick();
    await tick();
    expect(sent).toEqual([ninth, `pr-${WRITE_ASK_CAP + 2}`]);
    expect(h.supervisor.cards.get("integration-ask-pr-1")).toBeUndefined();
  });

  // Review INF-7935: a Not now kept its turn-downs only once the click's
  // writes ran, so a stop first, or the capped list dropping the taken rows
  // first, lost them and a decision model could screen what the captain
  // declined (INF-7339 piece 6). Review INF-7941: the turn-downs commit or
  // roll back with the card's own resolution, and are written once.
  it("keeps every row's turn-down in the write that resolves a Not now, past a stop and the capped list", async () => {
    const crewmate = fakeCrewmate();
    const send = vi.fn(() => new Promise<never>(() => {}));
    const h = setup(crewmate, { sendTakenIntegrationAsk: send });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Ship the queue's GitHub part",
      intent: intentOf("ship the queue's GitHub part"),
    });
    await tick();
    const issue: IntegrationAsk = {
      ...ask(3),
      action: "comment",
      label: "Comment on GitHub",
      signature: '["comment","changes"]',
    };
    for (const kept of [ask(1), ask(2), issue]) {
      h.tasks.delivery.keepWriteAsk(taskId, kept);
      h.supervisor.integrationAsks.askIntegration(taskId, kept);
    }
    await endTurn(crewmate, taskId, "The pull requests wait on the captain's click.");
    expect(
      [
        ...(h.supervisor.cards.get("integration-ask-pr-1")?.body ?? "").matchAll(
          /data-inf-ask-row="([^"]+)"/g,
        ),
      ].map((match) => match[1]),
    ).toEqual(["pr-1", "pr-2", "pr-3"]);
    const offerId = h.supervisor.cards.get("integration-ask-pr-1")?.offerId;
    const declines = (tasks: Pick<TaskService, "get"> = h.tasks) =>
      (tasks.get(taskId)?.delivery?.integrationDeclines ?? []).map(
        ({ connection, action }) => `${connection} ${action}`,
      );
    const outcomes = () =>
      h.tasks.get(taskId)?.delivery?.writeAsks?.map((kept) => [kept.id, kept.outcome]);

    // The last row's turn-down fails to save: the two before it, and the
    // card's resolution, go back with it.
    const record = h.tasks.delivery.recordWriteAskOutcome.bind(h.tasks.delivery);
    const failing = vi
      .spyOn(h.tasks.delivery, "recordWriteAskOutcome")
      .mockImplementation((task, id, outcome) => {
        record(task, id, outcome);
        if (id === "pr-3") throw new Error("disk I/O error");
      });
    expect(() =>
      h.supervisor.cardActions.act(
        "integration-ask-pr-1",
        "deny",
        "chrome",
        { answers: [] },
        { id: "gesture-0001", offerId },
      ),
    ).toThrow("disk I/O error");
    failing.mockRestore();
    expect(declines()).toEqual([]);
    expect(outcomes()).toEqual([
      ["pr-3", undefined],
      ["pr-2", undefined],
      ["pr-1", undefined],
    ]);
    // The card is still waiting: its saved resolution rolled back with the turn-downs.
    const saved = new CardStore(h.db);
    expect(saved.resolutionOf("integration-ask-pr-1")).toBeUndefined();
    expect(h.supervisor.cards.get("integration-ask-pr-1")?.offerId).toBe(offerId);

    h.supervisor.cardActions.act(
      "integration-ask-pr-1",
      "deny",
      "chrome",
      { answers: [] },
      { id: "gesture-0002", offerId },
    );

    // Read before any await: what the click's own write committed.
    expect(saved.resolutionOf("integration-ask-pr-1")?.action).toBe("deny");
    expect(declines().sort()).toEqual(["c-github comment", "c-github write"]);
    expect(outcomes()).toEqual([
      ["pr-3", { kind: "refused", why: "The captain chose Not now. Nothing ran.", declined: true }],
      ["pr-2", { kind: "refused", why: "The captain chose Not now. Nothing ran.", declined: true }],
      ["pr-1", { kind: "refused", why: "The captain chose Not now. Nothing ran.", declined: true }],
    ]);
    await tick();
    await tick();
    expect(send).not.toHaveBeenCalled();
    const heard = [
      ...crewmate.promptCalls,
      ...crewmate.steer.mock.calls.map(([text]) => String(text)),
    ].join("\n");
    // The crewmate hears every row once, in the card's order.
    expect(
      [
        ...heard.matchAll(/click on ask (pr-\d) \((\w+)\) sent nothing: (.+?)(?= To ask again)/g),
      ].map((match) => match.slice(1).join(" ")),
    ).toEqual([
      "pr-1 write The captain chose Not now. Nothing ran.",
      "pr-2 write The captain chose Not now. Nothing ran.",
      "pr-3 comment The captain chose Not now. Nothing ran.",
    ]);

    // A full list of newer asks drops all three answered rows.
    for (let n = 10; n < 10 + WRITE_ASK_CAP; n++) h.tasks.delivery.keepWriteAsk(taskId, ask(n));
    const left = h.tasks.get(taskId)?.delivery?.writeAsks?.map((kept) => kept.id) ?? [];
    for (const row of ["pr-1", "pr-2", "pr-3"]) expect(left).not.toContain(row);
    const reopened = new TaskService({ db: h.db, strict: true });
    const restarted = reboot(
      { paths: h.paths, db: h.db, workspace: h.workspace },
      async () => fakeCrewmate(),
      { tasks: reopened },
    );
    restarted.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
    await tick();
    expect(declines(reopened).sort()).toEqual(["c-github comment", "c-github write"]);
    await restarted.disposeAll();
  });

  it("counts the asks waiting behind a card left with one row", () => {
    const card = integrationApprovalCard(
      ask(1),
      { id: "task-1", title: "Prove the queue" },
      {
        more: 2,
      },
    );
    expect(card.body).toContain('data-inf-asks-more="2"');
  });
});

// An unsafe data reader's web pages (docs/agents-reach.md, "Web pages"): the
// captain's plan put a page it waits to open on the reader's one approval
// card, as a row showing its whole address.
describe("a reader's web pages on its approval card", () => {
  const write: ForgeWriteAsk = {
    id: "fw-issue",
    kind: "github",
    host: "github.com",
    via: "project",
    place: "GitHub",
    method: "POST",
    path: "/repos/octo/meter/issues",
    body: JSON.stringify({ title: "Triage: the meter idles on a cold start" }),
    at: 1,
  };
  const page: WebReadAsk = {
    id: "wa-forum",
    kind: "web",
    url: "https://forum.meter.example/t/idle?from=12",
    place: "forum.meter.example",
    at: 2,
  };

  async function reader(answer: (ask: WebReadAsk) => WriteAskSent) {
    const crewmate = fakeCrewmate();
    const sent: { askId: string | null; choice: string }[] = [];
    const h = setup(crewmate, {
      sendTakenIntegrationAsk: async (_taskId, taken, choice) => {
        sent.push({ askId: "ask" in taken ? taken.ask.id : null, choice });
        if (!("ask" in taken) || taken.ask.kind !== "web")
          return { ok: false, call: "", place: "", outcome: { kind: "refused", why: "unused" } };
        return answer(taken.ask);
      },
    });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Triage the waiting issues",
      intent: intentOf("triage the waiting issues"),
    });
    await tick();
    return { ...h, crewmate, sent, taskId };
  }

  it("lists a page alone with its whole address under its own title", async () => {
    const h = await reader(() => {
      throw new Error("not clicked");
    });
    h.tasks.delivery.keepWriteAsk(h.taskId, page);
    expect(h.supervisor.integrationAsks.askForge(h.taskId, page)).toBe(false);
    const card = h.supervisor.cards.get(`write-ask-${page.id}`);
    expect(card?.title).toBe(cardReaderPagesTitle());
    expect(card?.body).toContain(`GET ${page.url}`);
    expect(card?.body).toContain(cardReaderPagesLead({ task: "Triage the waiting issues" }));
    expect(card?.body).not.toContain(
      cardReaderWritesLead({ task: "Triage the waiting issues", place: "GitHub" }),
    );
  });

  it("joins a reader's waiting integration call on its one card, whose title names the calls and the pages", async () => {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Triage the waiting issues",
      intent: {
        ...intentOf("triage the waiting issues"),
        constraints: [{ kind: "read-only" as const }],
      },
      shape: { unsafe_data_reader: true },
    });
    await tick();
    const note: IntegrationAsk = {
      id: "ia-note",
      kind: "integration",
      integration: "mcp-notes",
      connection: "mcp-notes#1",
      place: "Notes",
      action: "add_note",
      label: "Add a note",
      effect: "changes",
      signature: "add_note:changes",
      input: JSON.stringify({ text: "The meter idles on a cold start" }),
      at: 1,
    };
    h.tasks.delivery.keepWriteAsk(taskId, note);
    h.supervisor.integrationAsks.askIntegration(taskId, note);
    h.tasks.delivery.keepWriteAsk(taskId, page);
    expect(h.supervisor.integrationAsks.askForge(taskId, page)).toBe(true);

    const cards = h.supervisor.cards.snapshot().filter((card) => card.taskId === taskId);
    expect(cards.map((card) => card.id)).toEqual([`write-ask-${note.id}`]);
    const card = cards[0];
    expect(card?.title).toBe(cardReaderCallsPagesTitle());
    expect(card?.body).toContain(cardReaderCallsLead({ task: "Triage the waiting issues" }));
    expect(card?.body).toContain(cardReaderPagesLead({ task: "Triage the waiting issues" }));
    expect(card?.body).toContain(`GET ${page.url}`);
    expect(card?.body?.match(/checked>/g)).toHaveLength(2);
  });

  it("joins a waiting write's card as a second ticked row, and the click opens the page once", async () => {
    const h = await reader((ask) => ({
      ok: true,
      ask,
      call: `GET ${ask.url}`,
      place: ask.place,
      outcome: { kind: "answered", status: 200, requestId: null },
      answer: "web_read part 1 of 1",
    }));
    h.tasks.delivery.keepWriteAsk(h.taskId, write);
    h.supervisor.integrationAsks.askForge(h.taskId, write);
    h.tasks.delivery.keepWriteAsk(h.taskId, page);
    expect(h.supervisor.integrationAsks.askForge(h.taskId, page)).toBe(true);
    await endTurn(h.crewmate, h.taskId, "A write and a page wait on the captain.");
    const prompts = h.crewmate.promptCalls.length;
    const cardId = `write-ask-${write.id}`;
    const card = h.supervisor.cards.get(cardId);
    expect(card?.title).toBe(cardReaderAsksTitle({ place: "GitHub" }));
    const rows = [
      ...(card?.body ?? "").matchAll(
        /data-inf-ask-row="([^"]+)"[\s\S]*?inf-ask-call inf-mono">([^<]+)</g,
      ),
    ].map((match) => [match[1], match[2]]);
    expect(rows).toEqual([
      [write.id, "POST /repos/octo/meter/issues"],
      [page.id, "GET https://forum.meter.example/t/idle?from=12"],
    ]);
    expect(card?.body?.match(/checked>/g)).toHaveLength(2);
    expect(card?.actions.map((action) => action.label)).toEqual([
      INTEGRATION_APPROVAL_WORDS.deny,
      INTEGRATION_APPROVAL_WORDS.once,
    ]);

    h.supervisor.cardActions.act(cardId, "once", "chrome", undefined, {
      id: "gesture-0001",
      offerId: h.supervisor.cards.get(cardId)?.offerId,
    });
    await tick();
    await tick();
    // Oldest first, each once: this stand-in answers only the page.
    expect(h.sent).toEqual([
      { askId: write.id, choice: "once" },
      { askId: page.id, choice: "once" },
    ]);
    const heard = h.crewmate.promptCalls.slice(prompts).join("\n");
    expect(heard).toContain(
      `${WRITE_ANSWERED_LEAD} ${page.id} (GET ${page.url}): the page opened once, signed out, and answered 200.`,
    );
    expect(heard).toContain("web_read part 1 of 1");
  });
});

// INF-7012's approved plan, piece 1: "Google's elicitation prompt is relayed
// to the captain on a card and never answered by the host".
describe("a place's own question on its confirmation card", () => {
  const ask = (id: string, at: number): IntegrationAsk => ({
    id,
    kind: "integration",
    integration: "google",
    connection: "google#1",
    place: "Google",
    action: "send_message",
    label: "Send an email",
    effect: "sends",
    signature: '["Send an email","sends"]',
    reason: "Tell Lena the invoice is paid.",
    input: JSON.stringify({ to: ["lena@ortiz-studio.com"], body: "Sent the payment today." }),
    at,
  });
  // Gmail's question for a send, as Google's approval guide shows it: its
  // message, its question line and its four choices in Google's order.
  const question = {
    message: "**Send an email** to lena@ortiz-studio.com?\n\nSubject: Paid <invoice 2214>",
    question: "Allow Infinitary to use send_message for these recipients?",
    options: [
      { value: "ALLOW_ONCE", label: "Allow once" },
      { value: "ALLOW_AUDIENCE_ALWAYS", label: "Always allow for these recipients" },
      { value: "ALLOW_TOOL_ALWAYS", label: "Always allow this tool" },
      { value: "DENY_ONCE", label: "Don't allow" },
    ],
    state: '{"tool":"send_message"}',
    asker: "Gmail",
  };

  // INF-7092's approved spec: "One footer button per Google choice, with
  // Google's labels, Allow once as the default and Don't allow as the
  // declining button", one click answering, and the card naming Gmail.
  it("raises its own card naming Gmail, with one button per Google choice, and a click sends that pick once", async () => {
    const crewmate = fakeCrewmate();
    const sent: { askId: string | null; choice: string; picked?: string }[] = [];
    const h = setup(crewmate, {
      sendTakenIntegrationAsk: async (_taskId, taken, choice, picked) => {
        sent.push({ askId: "ask" in taken ? taken.ask.id : null, choice, picked });
        return { ok: false, call: "", place: "", outcome: { kind: "refused", why: "unused" } };
      },
    });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Answer Lena",
      intent: intentOf("answer Lena"),
    });
    await tick();
    // An ordinary ask to the same connection waits on its card already.
    const waiting = ask("ia-label", 1);
    h.tasks.delivery.keepWriteAsk(taskId, waiting);
    h.supervisor.integrationAsks.askIntegration(taskId, waiting);
    const confirm = { ...ask("ia-send", 2), confirm: question };
    h.tasks.delivery.keepWriteAsk(taskId, confirm);
    expect(h.supervisor.integrationAsks.askIntegration(taskId, confirm)).toBe(false);
    // A later ordinary ask joins the waiting card, never the question's.
    const later = ask("ia-later", 3);
    h.tasks.delivery.keepWriteAsk(taskId, later);
    expect(h.supervisor.integrationAsks.askIntegration(taskId, later)).toBe(true);
    await endTurn(crewmate, taskId, "Google's question waits on the captain.");

    const cardId = `integration-ask-${confirm.id}`;
    const card = h.supervisor.cards.get(cardId);
    expect(h.supervisor.cards.get(`integration-ask-${waiting.id}`)?.body).toContain(
      `data-inf-ask-row="${later.id}"`,
    );
    expect(card?.body).not.toContain("data-inf-ask-row");
    expect(card?.title).toBe(integrationsConfirmTitle({ asker: "Gmail", action: "Send an email" }));
    // Google's Markdown bold shows as bold, and its other words as text, never markup.
    expect(card?.body).toContain(
      "<strong>Send an email</strong> to lena@ortiz-studio.com?\n\nSubject: Paid &lt;invoice 2214&gt;",
    );
    expect(card?.body).toContain(question.question);
    expect(card?.body).toContain(integrationsConfirmKeeps({ asker: "Gmail" }));
    // The choices are the card's buttons, so the body holds no field to pick in.
    expect(card?.body).not.toContain("<input");
    // Google's Always choices are quiet, so Google's long labels keep a row of
    // their own and Don't allow stays beside Allow once.
    expect(
      card?.actions.map(
        (action) =>
          `${action.label} ${action.variant}${action.default ? " (default)" : ""}${action.declines ? " (declines)" : ""}`,
      ),
    ).toEqual([
      "Allow once primary (default)",
      "Always allow for these recipients ghost",
      "Always allow this tool ghost",
      "Don't allow secondary (declines)",
    ]);
    expect(sent).toEqual([]);

    const tool = card?.actions.find((action) => action.label === "Always allow this tool");
    h.supervisor.cardActions.act(
      cardId,
      tool?.id ?? "",
      "chrome",
      { answers: [] },
      {
        id: "gesture-0001",
        offerId: h.supervisor.cards.get(cardId)?.offerId,
      },
    );
    await tick();
    await tick();
    expect(sent).toEqual([{ askId: confirm.id, choice: "once", picked: "ALLOW_TOOL_ALWAYS" }]);
  });

  // INF-9048, the captain's answer "Always allow this tool: one question per send after one
  // click": on Gmail's question about the send itself, Always allow this tool is the default
  // while Infinitary asks before each send, and Allow once while the action is Always allowed;
  // the card is drawn again when the captain changes that rule.
  it("makes Always allow this tool the default on a send's own question while the action asks, and follows the rule", async () => {
    let rule: "ask" | "allow" = "ask";
    const asked: [string, string | undefined, string][] = [];
    const h = setup(fakeCrewmate(), {
      integrations: {
        forTask: () => {
          throw new Error("no crewmate calls here");
        },
        actionRule: (id, connection, action) => {
          asked.push([id, connection, action]);
          return rule;
        },
      },
    });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Answer Lena",
      intent: intentOf("answer Lena"),
    });
    await tick();
    const send = { ...ask("ia-send-own", 2), confirm: { ...question, tool: "send_message" } };
    h.tasks.delivery.keepWriteAsk(taskId, send);
    h.supervisor.integrationAsks.askIntegration(taskId, send);
    const cardId = `integration-ask-${send.id}`;
    const drawn = () => {
      const card = h.supervisor.cards.get(cardId);
      return {
        buttons: card?.actions.map(
          (action) => `${action.label} ${action.variant}${action.default ? " (default)" : ""}`,
        ),
        body: card?.body ?? "",
      };
    };
    const words = { asker: "Gmail", action: "Send an email" };

    expect(drawn().buttons).toEqual([
      "Allow once secondary",
      "Always allow for these recipients ghost",
      "Always allow this tool primary (default)",
      "Don't allow secondary",
    ]);
    expect(drawn().body).toContain(escapeCardText(integrationsConfirmSendAsks(words)));
    expect(drawn().body).not.toContain(
      escapeCardText(integrationsConfirmKeeps({ asker: "Gmail" })),
    );
    // The rule is read for the connection the ask was made through, never another by the same id.
    expect(asked).toContainEqual(["google", "google#1", "send_message"]);

    rule = "allow";
    h.supervisor.integrationAsks.redrawQuestions();
    expect(drawn().buttons).toEqual([
      "Allow once primary (default)",
      "Always allow for these recipients ghost",
      "Always allow this tool ghost",
      "Don't allow secondary",
    ]);
    // INF-10361: at Always allowed nothing of Infinitary's asks, so the Always line says
    // that after an Always choice nothing asks before the send.
    expect(drawn().body).toContain(escapeCardText(integrationsConfirmNothingAsks(words)));
    // INF-10361: Google's question is the only one before the call, so it shows the crewmate's reason.
    expect(drawn().body).toContain(escapeCardText(integrationsConfirmWhyCrewmate()));
    expect(drawn().body).toContain(escapeCardText("Tell Lena the invoice is paid."));

    rule = "ask";
    h.supervisor.integrationAsks.redrawQuestions();
    expect(drawn().buttons?.find((button) => button.endsWith("(default)"))).toBe(
      "Always allow this tool primary (default)",
    );
  });

  // INF-9048: "Reads and step questions keep Allow once", and so does a question kept before
  // the app named the call it asks about, whatever the action's rule. The captain's answer on
  // its review: "Keep Allow once when Infinitary did not ask about that send".
  it("keeps Allow once the default on a read step's question, a read's, one kept before it named its call, and a send the app ran with no card of its own", async () => {
    const h = setup(fakeCrewmate(), {
      integrations: {
        forTask: () => {
          throw new Error("no crewmate calls here");
        },
        actionRule: () => "ask",
      },
    });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Answer Lena",
      intent: intentOf("answer Lena"),
    });
    await tick();
    const step = {
      ...ask("ia-step", 2),
      confirm: { ...question, tool: "get_message", step: "get_message" },
    };
    const read = {
      ...ask("ia-read", 3),
      action: "read_message",
      label: "Read a message",
      effect: "reads" as const,
      confirm: { ...question, tool: "get_thread" },
    };
    const older = { ...ask("ia-older", 4), confirm: question };
    const unasked = {
      ...ask("ia-unasked", 5),
      confirm: { ...question, tool: "send_message", unasked: true as const },
    };
    for (const kept of [step, read, older, unasked]) {
      h.tasks.delivery.keepWriteAsk(taskId, kept);
      h.supervisor.integrationAsks.askIntegration(taskId, kept);
      const card = h.supervisor.cards.get(`integration-ask-${kept.id}`);
      expect(card?.actions.find((action) => action.default)?.label).toBe("Allow once");
      expect(card?.body).toContain(escapeCardText(integrationsConfirmKeeps({ asker: "Gmail" })));
    }
  });

  // INF-7093's review: a panel's Don't allow turns its ask down as Not now
  // does on any approval card, so a panel calling on a timer is not asked
  // again, and the panel's card names the panel, since Google's words name
  // no asker.
  it("names the panel on its card, and a panel's Don't allow or Not now turns the panel's ask down", async () => {
    const sent: { askId: string | null; choice: string; picked?: string }[] = [];
    const panelAskAnswered = vi.fn();
    const h = setup(fakeCrewmate(), {
      sendTakenIntegrationAsk: async (_rowId, taken, choice, picked) => {
        sent.push({ askId: "ask" in taken ? taken.ask.id : null, choice, picked });
        return { ok: false, call: "", place: "", outcome: { kind: "refused", why: "unused" } };
      },
      panelAskAnswered,
    });
    const panel = { key: "inbox-panel", title: "Inbox glance" };
    const raise = (id: string, at: number) =>
      h.supervisor.integrationAsks.askIntegrationForPanel({
        ...ask(id, at),
        by: "panel",
        panel,
        confirm: question,
      });

    const denied = raise("ia-panel-deny", 4);
    expect(h.supervisor.cards.get(denied)?.meta).toBe("Inbox glance");
    const deny = h.supervisor.cards.get(denied)?.actions.find((action) => action.declines);
    h.supervisor.cardActions.act(denied, deny?.id ?? "", "chrome", { answers: [] });
    await tick();
    const allowed = raise("ia-panel-allow", 5);
    const once = h.supervisor.cards.get(allowed)?.actions.find((action) => action.default);
    h.supervisor.cardActions.act(allowed, once?.id ?? "", "chrome", { answers: [] });
    await tick();

    // An ordinary approval card, with no question of the place's own.
    const ordinary = h.supervisor.integrationAsks.askIntegrationForPanel({
      ...ask("ia-panel-not-now", 6),
      by: "panel",
      panel,
    });
    h.supervisor.cardActions.act(ordinary, "deny", "chrome", { answers: [] });
    await tick();

    expect(sent).toEqual([
      { askId: "ia-panel-deny", choice: "once", picked: "DENY_ONCE" },
      { askId: "ia-panel-allow", choice: "once", picked: "ALLOW_ONCE" },
      { askId: "ia-panel-not-now", choice: "deny", picked: undefined },
    ]);
    expect(panelAskAnswered.mock.calls).toEqual([
      ["ia-panel-deny", true],
      ["ia-panel-allow", false],
      ["ia-panel-not-now", true],
    ]);
  });

  // Review INF-8386: Sheets asked before naming a new sheet's tabs, after Drive made
  // the file. The crewmate's Not now never reaches the service, so the card's own
  // turn-down must still tell the crew the sheet exists, or it may make a second one.
  it("tells the crewmate what already ran when the captain says Not now to a question asked partway through", async () => {
    const crewmate = fakeCrewmate();
    const send = vi.fn();
    const h = setup(crewmate, { sendTakenIntegrationAsk: send });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Track lens rentals",
      intent: intentOf("track lens rentals"),
    });
    await tick();
    const ran =
      "Before Google asked, this action already ran Google Drive create_file (id 1sheetLens7), which no answer undoes.";
    const tabs: IntegrationAsk = {
      ...ask("ia-tabs", 2),
      action: "create_spreadsheet",
      label: "Make a Google Sheet",
      effect: "changes",
      reason: "Track the lens rentals.",
      input: JSON.stringify({ title: "Lens rental", tabs: ["Lenses"] }),
      confirm: {
        message: "**Update** the spreadsheet Lens rental?",
        options: [{ value: "ALLOW_ONCE", label: "Allow once" }],
        state: '{"tool":"update_spreadsheet"}',
        asker: "Google Sheets",
        ran,
      },
    };
    h.tasks.delivery.keepWriteAsk(taskId, tabs);
    h.supervisor.integrationAsks.askIntegration(taskId, tabs);
    await endTurn(crewmate, taskId, "Google's question waits on the captain.");

    const cardId = `integration-ask-${tabs.id}`;
    const notNow = h.supervisor.cards.get(cardId)?.actions.find((action) => action.declines);
    h.supervisor.cardActions.act(cardId, notNow?.id ?? "", "chrome", { answers: [] });
    await tick();
    await tick();

    expect(send).not.toHaveBeenCalled();
    expect(
      h.tasks.get(taskId)?.delivery?.writeAsks?.find((kept) => kept.id === tabs.id)?.outcome,
    ).toEqual({
      kind: "refused",
      why: `The captain chose Not now. Nothing ran. ${ran}`,
      declined: true,
    });
    const heard = [
      ...crewmate.promptCalls,
      ...crewmate.steer.mock.calls.map(([text]) => String(text)),
    ].join("\n");
    expect(heard).toContain(ran);
  });

  // INF-7092's approved spec: "Not now goes when Google offers Don't allow
  // ... It stays only for a question without a deny choice."
  it("keeps Not now only for a question with no Don't allow, and names the place on a question kept before its asker", () => {
    const { asker: _asker, ...older } = question;
    const card = integrationApprovalCard(
      {
        ...ask("ia-send", 2),
        confirm: { ...older, options: [{ value: "ALLOW_ONCE", label: "Allow once" }] },
      },
      { id: "task-1", title: "Answer Lena" },
    );
    expect(card.title).toBe(integrationsConfirmTitle({ asker: "Google", action: "Send an email" }));
    // With no Always choice offered, nothing is said of who keeps one.
    expect(card.body).not.toContain(integrationsConfirmKeeps({ asker: "Google" }));
    expect(
      card.actions.map((action) => [
        action.label,
        action.effect?.kind === "request_write" ? action.effect.integration : undefined,
        action.effect?.kind === "request_write" ? action.effect.pick : undefined,
        action.default === true,
        action.declines === true,
      ]),
    ).toEqual([
      [integrationsConfirmNotNow(), "deny", undefined, false, true],
      ["Allow once", "once", "ALLOW_ONCE", true, false],
    ]);
  });

  // INF-8374: every card in the captain's chain read Gmail asks before “Send a message”,
  // including those where Google asked only to read the mail being answered. The task
  // asked that such a card name what Google asks to run.
  it("names the read Google asks about as a step of the action, not as the send", () => {
    const step = {
      ...question,
      message: "**Read** this email?",
      question: "Allow Infinitary to use get_message for this email?",
      step: "get_message",
    };
    const card = integrationApprovalCard(
      { ...ask("ia-read", 2), confirm: step },
      { id: "task-1", title: "Answer Lena" },
    );
    expect(card.title).toBe(
      integrationsConfirmStepTitle({
        asker: "Gmail",
        step: "get_message",
        action: "Send an email",
      }),
    );
    expect(card.title).not.toBe(
      integrationsConfirmTitle({ asker: "Gmail", action: "Send an email" }),
    );
    expect(card.body).toContain(
      escapeCardText(
        integrationsConfirmStepLine({
          asker: "Gmail",
          step: "get_message",
          action: "Send an email",
        }),
      ),
    );
    // The same question about the send itself keeps the action's title and no step line.
    const own = integrationApprovalCard(
      { ...ask("ia-send", 3), confirm: question },
      { id: "task-1", title: "Answer Lena" },
    );
    expect(own.body).not.toContain(
      escapeCardText(
        integrationsConfirmStepLine({
          asker: "Gmail",
          step: "get_message",
          action: "Send an email",
        }),
      ),
    );
  });
});
