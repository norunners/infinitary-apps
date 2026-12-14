import type { FmEvent } from "@shared/events";
import type { LastTurn } from "@shared/lastTurn";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { takeCharacterEmote } from "../character/emoteSignal";
import { keepConversationVisit, keptConversationVisit } from "./conversationVisit";
import { CONVERSATION_ENTRY_ID, centerView, shownEntry, stackOf } from "./stack";
import { useShellStore } from "./store";
import { card, DECIDE, resetShell } from "./storeTestKit";

describe("the first mate's turn, the card stack and a recording move apart", () => {
  beforeEach(resetShell);

  it("heats only for Firstmate's own turn; cards are layout, not heat", () => {
    const state = () => useShellStore.getState();
    state().applyCards([card({ id: "n1", status: "ready", body: "A fact." })]);
    expect(stackOf(state()).map((entry) => entry.id)).toEqual(["n1"]);
    expect(state()).toMatchObject({ firstmateBusy: false, recording: false });
    state().applyEvent({ type: "firstmate_state", busy: true });
    expect(state().firstmateBusy).toBe(true);
    state().applyCards([]);
    expect(stackOf(state())).toHaveLength(0);
    expect(state().firstmateBusy).toBe(true);
    state().applyEvent({ type: "firstmate_state", busy: false });
    expect(state()).toMatchObject({ firstmateBusy: false, recording: false });
    useShellStore.setState({ recording: true });
    state().applyCards([card({ id: "n2", status: "ready", body: "Another fact." })]);
    state().applyEvent({ type: "firstmate_state", busy: true });
    expect(state()).toMatchObject({ recording: true, firstmateBusy: true });
    expect(stackOf(state())).toHaveLength(1);
  });
});

describe("the first mate shortening its conversation", () => {
  beforeEach(resetShell);

  // INF-3011: the character plays the cinch once per shortening, even one heard only ending.
  it("counts each start of a shortening once and keeps whether one runs", () => {
    const state = () => useShellStore.getState();
    const starts = state().firstmateFoldStarts;
    state().applyEvent({ type: "firstmate_state", busy: true });
    expect(state()).toMatchObject({ firstmateFolding: false, firstmateFoldStarts: starts });
    state().applyEvent({ type: "firstmate_state", busy: true, folding: true });
    state().applyEvent({ type: "firstmate_state", busy: true, folding: true });
    expect(state()).toMatchObject({ firstmateFolding: true, firstmateFoldStarts: starts + 1 });
    state().applyEvent({ type: "firstmate_state", busy: true, folding: false });
    expect(state()).toMatchObject({ firstmateFolding: false, firstmateFoldStarts: starts + 1 });
    state().applyEvent({ type: "firstmate_state", busy: true, folding: true });
    state().applyEvent({ type: "firstmate_state", busy: false });
    expect(state()).toMatchObject({
      firstmateBusy: false,
      firstmateFolding: false,
      firstmateFoldStarts: starts + 2,
    });
  });
});

describe("emotes on task_changed (task-system P5)", () => {
  const drain = () => {
    const taken: string[] = [];
    for (let emote = takeCharacterEmote(); emote; emote = takeCharacterEmote()) taken.push(emote);
    return taken;
  };
  afterEach(drain);

  const changed = (
    overrides: Partial<Extract<FmEvent, { type: "task_changed" }>>,
  ): Extract<FmEvent, { type: "task_changed" }> => ({
    type: "task_changed",
    taskId: "t1",
    key: "NIA-1",
    kind: "work",
    status: "done",
    from: "active",
    activity: null,
    closedReason: "landed",
    seq: 1,
    ...overrides,
  });

  it("celebrates work landing or merging, once per transition", () => {
    drain();
    const { applyEvent } = useShellStore.getState();
    applyEvent(changed({}));
    expect(drain()).toEqual(["celebrate"]);
    applyEvent(changed({ closedReason: "merged", from: "active" }));
    expect(drain()).toEqual(["celebrate"]);
    // The worktree going, a card resolving: later writes on the closed row.
    applyEvent(changed({ from: "done" }));
    expect(drain()).toEqual([]);
    applyEvent(changed({ kind: "question", closedReason: "answered", from: "open" }));
    applyEvent(changed({ kind: "operation", closedReason: "settled", from: "open" }));
    expect(drain()).toEqual([]);
  });

  it("celebrates an answer task delivering, and never a question being answered", () => {
    drain();
    const { applyEvent } = useShellStore.getState();
    // An answer task closes done/answered when the captain resolves its card
    // (Task B): that is a delivery, so it celebrates like a landing.
    applyEvent(changed({ closedReason: "answered", from: "active" }));
    expect(drain()).toEqual(["celebrate"]);
    // The same reason on a question row is the Firstmate answering a
    // one-off: keyed on the event's kind, it fires nothing.
    applyEvent(changed({ kind: "question", closedReason: "answered", from: "active" }));
    expect(drain()).toEqual([]);
  });

  it("queues an emote requested by the Firstmate tool", () => {
    drain();
    useShellStore.getState().applyEvent({ type: "firstmate_emote", emote: "ponder" });
    expect(drain()).toEqual(["ponder"]);
  });

  it("is confused by a task failing for good and by a failed turn, deduplicated", () => {
    drain();
    const { applyEvent } = useShellStore.getState();
    applyEvent(changed({ status: "dropped", closedReason: "failed" }));
    applyEvent({ type: "turn_failed", taskId: "t1", error: "boom" });
    expect(drain()).toEqual(["confused"]);
    applyEvent(changed({ status: "dropped", closedReason: "cancelled" }));
    expect(drain()).toEqual([]);
  });
});

describe("the last turn above the input (./LastTurn, docs/composer.md)", () => {
  const T0 = 1_700_000_000_000;
  const state = () => useShellStore.getState();
  const drain = () => {
    const out: string[] = [];
    for (let next = takeCharacterEmote(); next; next = takeCharacterEmote()) out.push(next);
    return out;
  };
  const lastTurn = vi.fn(async () => null as LastTurn | null);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    lastTurn.mockReset();
    vi.stubGlobal("window", {
      infinitary: {
        conversation: { send: vi.fn(async () => ({ ok: true as const })), lastTurn },
      },
    });
    resetShell();
    drain();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    resetShell();
  });

  it("starts a round with each message sent, keeps the round before it, and the turn that read it fills in the reply", () => {
    state().applyEvent({ type: "user_turn", text: "How is the alpha coming along?" });
    expect(state().lastTurn).toEqual({
      you: "How is the alpha coming along?",
      reply: null,
      previous: null,
    });
    expect(state().lastTurnSeq).toBe(1);
    state().applyEvent({ type: "firstmate_reply", text: "The alpha is cut" });
    expect(state().lastTurn).toEqual({
      you: "How is the alpha coming along?",
      reply: { text: "The alpha is cut" },
      previous: null,
    });
    // INF-1771, the captain's ask: "allow last two rounds of messages
    // instead of one round". The next message becomes the newest round and
    // the round it follows the older one; its reply is not yet given.
    state().applyEvent({ type: "user_turn", text: "Merge it" });
    expect(state().lastTurn).toEqual({
      you: "Merge it",
      reply: null,
      previous: { you: "How is the alpha coming along?", reply: { text: "The alpha is cut" } },
    });
    expect(state().lastTurnSeq).toBe(2);
    state().applyEvent({ type: "firstmate_reply", text: "Something went wrong", problem: true });
    expect(state().lastTurn?.reply).toEqual({ text: "Something went wrong", problem: true });
    state().applyEvent({ type: "user_turn", text: "Try again" });
    expect(state().lastTurn).toEqual({
      you: "Try again",
      reply: null,
      previous: { you: "Merge it", reply: { text: "Something went wrong", problem: true } },
    });
  });

  // INF-6763's approved plan, part 2: the undo turn's line stands on the
  // message taken back, which a replacement has made the older round.
  it("puts an undo line beside the taken-back message it names, and others beside the newest", () => {
    useShellStore.setState({
      lastTurn: {
        askId: "second",
        you: "rename the beta channel instead",
        reply: { text: "Filed the rename." },
        previous: {
          askId: "first",
          you: "rename the release channel",
          reply: null,
          takenBack: true,
        },
      },
    });
    const seq = state().lastTurnReplySeq;
    state().applyEvent({
      type: "firstmate_reply",
      text: "Took it back: dropped its task.",
      askId: "first",
    });
    expect(state().lastTurn).toMatchObject({
      reply: { text: "Filed the rename." },
      previous: { askId: "first", reply: { text: "Took it back: dropped its task." } },
    });
    expect(state().lastTurnReplySeq).toBe(seq);
    state().applyEvent({ type: "firstmate_reply", text: "Renamed it.", askId: "second" });
    expect(state().lastTurn?.reply).toEqual({ text: "Renamed it." });
    expect(state().lastTurnReplySeq).toBe(seq + 1);
  });

  // The review of the desktop take back: a message sent from anywhere (a
  // card's line, the command, the phone) is named by its receipt, so it
  // may be taken back without a reload; and a line naming neither round
  // never lands on the newest.
  it("names the newest round from its receipt, and draws no line naming neither round", () => {
    state().applyEvent({
      type: "user_turn",
      text: "rename the release channel",
      askId: "first",
      sentAt: 1_000,
    });
    state().applyEvent({
      type: "user_turn",
      text: "and the beta one",
      askId: "second",
      sentAt: 2_000,
    });
    expect(state().lastTurn).toMatchObject({
      askId: "second",
      sentAt: 2_000,
      previous: { askId: "first", sentAt: 1_000 },
    });
    const before = state().lastTurn;
    state().applyEvent({
      type: "firstmate_reply",
      text: "Took it back: dropped its task.",
      askId: "older-than-both",
    });
    expect(state().lastTurn).toBe(before);
  });

  it("puts no reply up before any message, and leaves emote words to the reply line", () => {
    state().applyEvent({ type: "firstmate_reply", text: "Got it" });
    expect(state().lastTurn).toBeNull();
    state().applyEvent({ type: "user_turn", text: "Salute me" });
    state().applyEvent({ type: "firstmate_emote", emote: "salute", text: "On it" });
    // The motion still plays; only the core's reply line changes the area.
    expect(drain()).toEqual(["salute"]);
    expect(state().lastTurn).toEqual({ you: "Salute me", reply: null, previous: null });
  });

  it("reads the last turn back from the core as the window opens", async () => {
    lastTurn.mockResolvedValueOnce({ you: "Remember that I squash", reply: { text: "Noted" } });
    await state().loadLastTurn();
    expect(state().lastTurn).toEqual({ you: "Remember that I squash", reply: { text: "Noted" } });
  });

  it("keeps a message seen sent while the read was out, which is newer than the read", async () => {
    let answer: (turn: LastTurn | null) => void = () => {};
    lastTurn.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const reading = state().loadLastTurn();
    state().applyEvent({ type: "user_turn", text: "A newer message" });
    answer({ you: "An older message", reply: { text: "Got it" } });
    await reading;
    expect(state().lastTurn).toEqual({ you: "A newer message", reply: null, previous: null });
  });

  // INF-6337's plan, the captain's Approve and build: "clicking would open
  // up a full card with something more like a chat UX" - one conversation
  // the window holds, at the round pressed, which a past card opened from it
  // returns to and Esc's close takes away. INF-10197's approved plan makes it
  // a view of its own beside the list and the stack: "The conversation
  // leaves the card stack's entries, so the pager counts cards only and
  // paging never lands on it."
  it("opens the conversation at the round pressed as a view the pager never counts, which a past card returns to", () => {
    useShellStore.setState({
      cards: [card({ id: "decision", status: "ready", actions: DECIDE })],
      records: [],
      cardIndex: 0,
    });
    const shown = () => shownEntry(state())?.id;
    state().openConversation();
    expect(state().conversation).toEqual({});
    expect(shown()).toBe(CONVERSATION_ENTRY_ID);
    expect(stackOf(state()).map((entry) => entry.id)).toEqual(["decision"]);
    // An arrow from the conversation steps to the stack, at the card it held.
    state().nextCard();
    expect(state().conversation).toBeNull();
    expect(shown()).toBe("decision");
    state().openConversation({ at: "older" });
    expect(shownEntry(state())?.conversation).toEqual({ at: "older" });
    state().openCardFromConversation("answered");
    expect(shown()).toBe("past:answered");
    state().closeRecord();
    expect(shown()).toBe(CONVERSATION_ENTRY_ID);
    state().closeRecord();
    expect(state().conversation).toBeNull();
    expect(state().records).toEqual([]);
    expect(shown()).toBe("decision");
  });

  // The approved plan: "A press opens the card in front, and Hide returns to the conversation".
  it("brings the conversation back up when a live card it opened is hidden, ahead of other cards", () => {
    const other = card({ id: "other", status: "ready", actions: DECIDE });
    const opened = card({ id: "decision", status: "ready", actions: DECIDE });
    useShellStore.setState({
      cards: [other, opened],
      records: [],
      cardIndex: 0,
      cardsSeeded: true,
    });
    const shown = () => shownEntry(state())?.id;
    state().openConversation();
    state().setConversationView("cards");
    state().openCardFromConversation("decision");
    expect(shown()).toBe("decision");
    state().applyCards([other, { ...opened, minimized: true }]);
    expect(shown()).toBe(CONVERSATION_ENTRY_ID);
    expect(state().conversation).toEqual({ view: "cards" });
  });

  // INF-10197's approved plan: "Esc returns the way you came, as `ConversationEntry.opened` does now."
  it("returns to the conversation from a live card it opened, at the view it kept, and to the list as it stood", () => {
    const cards = ["a", "b", "c"].map((id) => card({ id, status: "ready", actions: DECIDE }));
    useShellStore.setState({
      cards,
      records: [],
      cardIndex: 0,
      cardsSeeded: true,
      cardView: "list",
      listOpen: false,
    });
    state().openConversation();
    state().setConversationView("cards");
    state().openCardFromConversation("c");
    expect(shownEntry(state())?.id).toBe("c");
    expect(state().listOpen).toBe(true);
    state().returnToConversation();
    expect(shownEntry(state())?.id).toBe(CONVERSATION_ENTRY_ID);
    expect(state().conversation).toEqual({ view: "cards" });
    // The list it stood over rests again behind it, the card still on the stack.
    expect(state().listOpen).toBe(false);
    expect(stackOf(state()).map((entry) => entry.id)).toContain("c");
  });

  // INF-10197's approved switch, "lit where you are": the List segment shows the resting list,
  // even over a card opened from it, and leaves the conversation behind.
  it("shows the resting list from the conversation over a card opened from the list, and forgets the tile's card", () => {
    const cards = ["a", "b", "c"].map((id) => card({ id, status: "ready", actions: DECIDE }));
    useShellStore.setState({
      cards,
      records: [],
      cardIndex: 1,
      cardsSeeded: true,
      cardView: "list",
    });
    state().openListRow(1);
    expect(state().listOpen).toBe(true);
    state().openConversation();
    state().showView("list");
    expect(centerView(state())).toBe("list");
    expect(state().listOpen).toBe(false);
    expect(state().conversation).toBeNull();

    // A card a tile opened, then the list: that card no longer returns to the conversation.
    state().openConversation();
    state().openCardFromConversation("c");
    state().showView("list");
    expect(state().conversation).toBeNull();
    state().openListRow(2);
    state().applyCards(cards.filter((item) => item.id !== "c"));
    expect(centerView(state())).toBe("list");
  });

  // Main's rule: only a card that is shown is marked read, so N new leaves the conversation.
  it("shows the next new card in front of the conversation, which closes", () => {
    const cards = ["a", "b"].map((id) => card({ id, status: "ready", actions: DECIDE }));
    useShellStore.setState({
      cards,
      records: [],
      cardIndex: 0,
      cardsSeeded: true,
      unreadCardIds: ["b"],
    });
    state().openConversation();
    state().showNewCard();
    expect(state().conversation).toBeNull();
    expect(shownEntry(state())?.id).toBe("b");
    expect(state().unreadCardIds).not.toContain("b");
  });

  // INF-6364's review, the captain's choice: "Come back where you were reading, until you close it".
  it("keeps the conversation's visit through a card opened from it, until it closes or opens afresh", () => {
    useShellStore.setState({ cards: [], records: [], cardIndex: 0 });
    const visit = {
      loaded: { rounds: [], more: true, fallback: false, focus: null },
      atFoot: false,
    };
    state().openConversation();
    keepConversationVisit(visit);
    state().openCardFromConversation("answered");
    state().closeRecord();
    expect(keptConversationVisit()).toBe(visit);
    state().openConversation({ at: "older" });
    expect(keptConversationVisit()).toBeNull();
    keepConversationVisit(visit);
    state().closeRecord();
    expect(state().conversation).toBeNull();
    expect(keptConversationVisit()).toBeNull();
  });

  it("still ends the first-run hint on the first send", () => {
    useShellStore.setState({
      firstRun: { welcomedAt: null, firstTurnAt: null, gateOpen: false },
      inputText: "hello",
      attachments: [],
      pastes: [],
      recording: false,
      cards: [],
      records: [],
    });
    state().submit();
    expect(state().firstRun?.firstTurnAt).toBe(T0);
  });
});
