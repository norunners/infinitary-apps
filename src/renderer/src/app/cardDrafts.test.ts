import { CARD_DRAFTS, type CardDraft, type CardDraftChange } from "@shared/cardDrafts";
import type { FrameAnswer, FrameAnswers } from "@shared/plugins/bridge";
import { afterEach, describe, expect, it, vi } from "vitest";
import { draftStandIn } from "../../../../tests/helpers/cardDraftStandIn";
import { fillShownBodies } from "../cards/draftFill";
import { pageQueue } from "../cards/markedPictures";
import { startCardDrafts } from "./cardDrafts";
import { DRAFT_QUIET_MS } from "./draftSync";
import type { ShellState } from "./store";
import { holdsUnsentWords } from "./unsentWords";

// Intent (INF-5446's plan): a window whose first mate's computer lacks the
// `card-drafts` change keeps today's behavior - it reads no draft and sends
// none, and its picks stay its own.

type Listener = (state: ShellState, previous: ShellState) => void;

// No body is on screen in a node test; one that takes another window's
// answers is said so per test.
vi.mock("../cards/draftFill", () => ({ fillShownBodies: vi.fn(() => false) }));

const OLDER_VIEW = {
  role: "view",
  name: "MacBook Pro",
  address: "127.0.0.1",
  joinedAt: 1,
  contact: "in-reach",
  readOnly: null,
  heardAt: 1,
  caughtUp: 0,
};
/** A view whose home's welcome lists `card-drafts`, as its program says it in `ThisMac`. */
const VIEW = { ...OLDER_VIEW, cardDrafts: true };

function windowWith(
  changes: string[],
  thisMac: object = { role: "home", left: null },
  start: Partial<ShellState> = {},
) {
  /** The drafts the first mate's computer holds, as a reading answers them. */
  const held: CardDraft[] = [];
  // The first mate's own computer asks its first mate; a view reads its `ThisMac` instead.
  const healthcheck = vi.fn(async () => ({ changes }));
  const drafts = vi.fn(async (): Promise<CardDraft[]> => [...held]);
  let hear: (draft: CardDraft) => void = () => {};
  const draft = vi.fn(
    async (cardId: string, _change: CardDraftChange): Promise<{ draft: CardDraft }> => ({
      draft: { cardId, revision: 1, answers: [], words: "", notes: [] },
    }),
  );
  vi.stubGlobal("window", {
    infinitary: {
      app: { healthcheck },
      cards: {
        drafts,
        draft,
        onDraft: (listener: (draft: CardDraft) => void) => {
          hear = listener;
          return () => {};
        },
      },
    },
  });
  let state = {
    cards: [],
    cardsSnapshotLoaded: false,
    cardAnswers: {},
    replyDrafts: {},
    replyNotes: {},
    thisMac,
    ...start,
  } as unknown as ShellState;
  let listener: Listener = () => {};
  const change = (next: Partial<ShellState>) => {
    const previous = state;
    state = { ...state, ...next };
    listener(state, previous);
  };
  startCardDrafts(
    () => state,
    (update) =>
      change(typeof update === "function" ? (update(state) as Partial<ShellState>) : update),
    (next) => {
      listener = next;
      return () => {};
    },
  );
  const type = (words: string) => {
    const previous = state;
    state = { ...state, replyDrafts: { ...state.replyDrafts, "card-1": words } };
    listener(state, previous);
  };
  /** The link to the first mate came back, as `ThisMac` says it. */
  const back = (next: object) => {
    const previous = state;
    state = { ...state, thisMac: next } as unknown as ShellState;
    listener(state, previous);
  };
  /** The stack loads, or a later snapshot arrives, holding these cards. */
  const stack = (cards: object[]) =>
    change({ cards, cardsSnapshotLoaded: true } as unknown as Partial<ShellState>);
  /** Another window's change, as its live frame arrives and as the home then holds it. */
  const live = (next: CardDraft) => {
    held.splice(0, held.length, next);
    hear(next);
  };
  /** The card's body on screen reads its answers, as its frame posts them. */
  const read = (reading: FrameAnswers) =>
    change({ cardAnswers: { ...state.cardAnswers, "card-1": reading } });
  return { drafts, draft, healthcheck, type, back, stack, live, read, state: () => state };
}

/** This window's own storage, as a node test has none. */
function stubStorage(seed: Record<string, string> = {}) {
  const held = new Map(Object.entries(seed));
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => held.set(key, value),
    removeItem: (key: string) => held.delete(key),
  });
  return held;
}

const PICKED = {
  answered: 1,
  of: 1,
  changed: 1,
  picked: 1,
  answers: [{ name: "harbour", values: ["south"], changed: true }],
};

// A card whose body asks for a harbour and takes a note for the crew in a text field.
const SOUTH: FrameAnswer = {
  name: "harbour",
  values: ["south"],
  labels: ["South Basin"],
  changed: true,
};
const NORTH: FrameAnswer = { ...SOUTH, values: ["north"], labels: ["North Basin"] };
const note = (words: string): FrameAnswer => ({
  name: "crew_note",
  values: [words],
  changed: true,
});
const reading = (answers: FrameAnswer[]): FrameAnswers => ({
  answered: 2,
  of: 2,
  changed: 2,
  picked: 2,
  answers,
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("startCardDrafts", () => {
  it("reads and sends nothing when the first mate's computer lacks the change", async () => {
    vi.useFakeTimers();
    for (const thisMac of [undefined, OLDER_VIEW]) {
      const at = windowWith([], thisMac);
      at.stack([{ id: "card-1" }]);
      await vi.runAllTimersAsync();
      at.type("Start after the tide");
      await vi.advanceTimersByTimeAsync(DRAFT_QUIET_MS * 2);
      expect(at.drafts).not.toHaveBeenCalled();
      expect(at.draft).not.toHaveBeenCalled();
    }
  });

  it("reads every draft and sends a change once typing pauses when it has the change", async () => {
    vi.useFakeTimers();
    const at = windowWith([CARD_DRAFTS]);
    await vi.runAllTimersAsync();
    // Nothing is read before the stack loads, when no card's opening is known.
    expect(at.drafts).not.toHaveBeenCalled();
    at.stack([{ id: "card-1" }]);
    await vi.runAllTimersAsync();
    expect(at.drafts).toHaveBeenCalledTimes(1);
    at.type("Start after the tide");
    await vi.advanceTimersByTimeAsync(DRAFT_QUIET_MS * 2);
    expect(at.draft).toHaveBeenCalledTimes(1);
    expect(at.draft.mock.calls[0]?.[1]).toMatchObject({ words: "Start after the tide" });
  });

  // Intent (the captain's typed-there choice on INF-5374's review): a card's
  // words or notes taken from another window hold no app's restart here, as
  // the home keeps them; words typed in this window do, even over them.
  it("holds a restart only for card words and notes typed in this window", async () => {
    vi.useFakeTimers();
    stubStorage();
    const at = windowWith([CARD_DRAFTS], VIEW, {
      inputText: "",
      attachments: [],
      pastes: [],
      attachedFiles: [],
      replyPastes: {},
      replyFiles: {},
      replyImages: {},
    });
    at.stack([{ id: "card-1" }]);
    await vi.runAllTimersAsync();
    expect(holdsUnsentWords(at.state())).toBe(false);
    const note = { id: "note-1", target: { kind: "point" }, comment: "Too dark" };
    at.live({
      cardId: "card-1",
      revision: 1,
      answers: [],
      words: "Start after the tide",
      notes: [note],
    } as unknown as CardDraft);
    expect(at.state().replyDrafts["card-1"]).toBe("Start after the tide");
    expect(at.state().replyNotes["card-1"]).toHaveLength(1);
    expect(holdsUnsentWords(at.state())).toBe(false);
    at.type("Start after the tide, then wait");
    expect(holdsUnsentWords(at.state())).toBe(true);
    // The card leaves, and with it what this window took for it.
    at.stack([]);
  });

  // Intent (the captain's wait-for-draft and typed-there choices on INF-5374's
  // review): a card answered or withdrawn at another computer leaves the
  // stack, and the words it held here show in no field, so they hold nothing;
  // a page's own queue of notes, with no card, still does.
  it("holds a restart for nothing a card answered elsewhere left behind", async () => {
    vi.useFakeTimers();
    stubStorage();
    const at = windowWith([CARD_DRAFTS], VIEW, {
      inputText: "",
      attachments: [],
      pastes: [],
      attachedFiles: [],
      replyPastes: {},
      replyFiles: {},
      replyImages: {},
    });
    at.stack([{ id: "card-1" }]);
    await vi.runAllTimersAsync();
    at.type("Start after the tide");
    expect(holdsUnsentWords(at.state())).toBe(true);
    // The card was answered at the other computer: the next snapshot no longer holds it.
    at.stack([]);
    expect(at.state().replyDrafts["card-1"]).toBe("Start after the tide");
    expect(holdsUnsentWords(at.state())).toBe(false);
    const note = { id: "note-1", target: { kind: "point" }, comment: "Too dark" };
    const page = { ...at.state(), replyNotes: { [pageQueue("task-1")]: [note] } };
    expect(holdsUnsentWords(page as unknown as ShellState)).toBe(true);
  });

  it("reads every draft again when a view's link comes back, however short the drop", async () => {
    vi.useFakeTimers();
    const at = windowWith([CARD_DRAFTS], VIEW);
    at.stack([{ id: "card-1" }]);
    await vi.runAllTimersAsync();
    expect(at.drafts).toHaveBeenCalledTimes(1);
    at.back({ ...VIEW, linkBack: 1 });
    await vi.runAllTimersAsync();
    expect(at.drafts).toHaveBeenCalledTimes(2);
    // The view knew its home keeps drafts from the welcome, so it asked the home nothing else.
    expect(at.healthcheck).not.toHaveBeenCalled();
  });

  it("drops the picks, words and notes of a card's earlier opening when it opens anew under its id", async () => {
    vi.useFakeTimers();
    stubStorage();
    const at = windowWith([CARD_DRAFTS]);
    at.stack([{ id: "card-1", lifecycleId: "opening-1" }]);
    await vi.runAllTimersAsync();
    at.type("Start after the tide");
    expect(at.state().replyDrafts).toEqual({ "card-1": "Start after the tide" });
    // The card closed and opened anew: the next snapshot names its new opening.
    at.stack([{ id: "card-1", lifecycleId: "opening-2" }]);
    expect(at.state().replyDrafts).toEqual({});
    expect(at.state().cardAnswers).toEqual({});
    expect(at.state().replyNotes).toEqual({});
  });

  it("drops picks restored at start that belong to an earlier opening of the card", async () => {
    vi.useFakeTimers();
    // Before the restart this window kept the card's draft at its first opening.
    stubStorage({
      "infinitary.cardDraftBase.card-1": JSON.stringify({
        lifecycle: "opening-1",
        revision: 0,
        parts: { "answer:harbour": 0 },
      }),
    });
    const at = windowWith([CARD_DRAFTS], undefined, { cardAnswers: { "card-1": PICKED } });
    at.stack([{ id: "card-1", lifecycleId: "opening-2" }]);
    expect(at.state().cardAnswers).toEqual({});
    await vi.advanceTimersByTimeAsync(DRAFT_QUIET_MS * 2);
    expect(at.draft).not.toHaveBeenCalled();
  });

  it("sends a pick restored at start that was never sent, even on a card with no draft yet", async () => {
    vi.useFakeTimers();
    stubStorage({
      "infinitary.cardDraftBase.card-1": JSON.stringify({
        lifecycle: "opening-1",
        revision: 0,
        parts: { "answer:harbour": 0 },
      }),
    });
    const at = windowWith([CARD_DRAFTS], undefined, { cardAnswers: { "card-1": PICKED } });
    at.stack([{ id: "card-1", lifecycleId: "opening-1" }]);
    await vi.advanceTimersByTimeAsync(DRAFT_QUIET_MS * 2);
    expect(at.draft).toHaveBeenCalledTimes(1);
    expect(at.draft.mock.calls[0]?.[1]).toMatchObject({
      since: 0,
      lifecycle: "opening-1",
      answers: [{ name: "harbour", values: ["south"] }],
    });
  });

  // Intent (INF-6671): a pick of the recommended option reads unchanged, yet
  // one this window kept as unsent still goes after its restart.
  it("sends a recommended pick restored at start that was never sent, though its answer reads unchanged", async () => {
    vi.useFakeTimers();
    stubStorage({
      "infinitary.cardDraftBase.card-1": JSON.stringify({
        lifecycle: "opening-1",
        revision: 0,
        parts: { "answer:harbour": 0 },
      }),
    });
    const recommended = {
      ...PICKED,
      changed: 0,
      answers: [{ name: "harbour", values: ["north"], changed: false }],
    };
    const at = windowWith([CARD_DRAFTS], undefined, { cardAnswers: { "card-1": recommended } });
    at.stack([{ id: "card-1", lifecycleId: "opening-1" }]);
    await vi.advanceTimersByTimeAsync(DRAFT_QUIET_MS * 2);
    expect(at.draft).toHaveBeenCalledTimes(1);
    expect(at.draft.mock.calls[0]?.[1]).toMatchObject({
      answers: [{ name: "harbour", values: ["north"], changed: false }],
    });
  });

  it("takes a reopened card's draft that arrived before the stack held the new opening", async () => {
    vi.useFakeTimers();
    stubStorage();
    const at = windowWith([CARD_DRAFTS]);
    at.stack([{ id: "card-1", lifecycleId: "opening-1" }]);
    await vi.runAllTimersAsync();
    at.live({
      cardId: "card-1",
      lifecycle: "opening-2",
      revision: 1,
      answers: [],
      words: "For the new offer",
      notes: [],
    });
    expect(at.state().replyDrafts).toEqual({});
    at.stack([{ id: "card-1", lifecycleId: "opening-2" }]);
    await vi.runAllTimersAsync();
    expect(at.state().replyDrafts).toEqual({ "card-1": "For the new offer" });
  });

  // Intent (INF-9066, the captain's "Re-pick the newest recommendation where
  // you have not touched the pick"): the revised draft arrives while the
  // earlier body is still on screen, which cannot show a newly added option;
  // the window's own answers still take it, so the revised body is born with
  // the new pick rather than writing the stale one back.
  it("keeps a draft's answer a body on screen took, so a body born later starts from it", async () => {
    vi.useFakeTimers();
    stubStorage();
    const earlier = {
      answered: 1,
      of: 1,
      changed: 0,
      picked: 1,
      answers: [{ name: "harbour", values: ["north"], changed: false }],
    };
    const at = windowWith([CARD_DRAFTS], undefined, { cardAnswers: { "card-1": earlier } });
    at.stack([{ id: "card-1", lifecycleId: "opening-1" }]);
    await vi.runAllTimersAsync();
    vi.mocked(fillShownBodies).mockReturnValueOnce(true);
    at.live({
      cardId: "card-1",
      lifecycle: "opening-1",
      revision: 2,
      answers: [{ name: "harbour", values: ["east"], changed: true }],
      words: "",
      notes: [],
    });
    expect(at.state().cardAnswers["card-1"]?.answers).toEqual([
      { name: "harbour", values: ["east"], changed: true },
    ]);
    await vi.advanceTimersByTimeAsync(DRAFT_QUIET_MS * 2);
    expect(at.draft).not.toHaveBeenCalled();
  });

  // Intent (INF-5446, docs/card-authoring.md "Unsent picks follow you"):
  // another window's change to a question being typed in waits until focus
  // leaves it, then shows only if the captain typed nothing there since it
  // arrived. The body's reading while it waits still shows the words typed
  // before; once the captain pauses longer than the quiet window, those
  // words went back as this window's change and replaced the waiting one
  // (tests/browser/card-drafts.test.tsx failing on a loaded runner).
  it("never sends back the words a body holds over another window's change to the question being typed in", async () => {
    vi.useFakeTimers();
    stubStorage();
    const typed = reading([SOUTH, note("Bring the chart")]);
    const at = windowWith([CARD_DRAFTS], undefined, { cardAnswers: { "card-1": typed } });
    // The home holds the words this window sent once the captain paused.
    at.live({
      cardId: "card-1",
      lifecycle: "opening-1",
      revision: 1,
      answers: typed.answers,
      words: "",
      notes: [],
    });
    at.stack([{ id: "card-1", lifecycleId: "opening-1" }]);
    await vi.runAllTimersAsync();
    vi.mocked(fillShownBodies).mockReturnValueOnce(true);
    at.live({
      cardId: "card-1",
      lifecycle: "opening-1",
      revision: 2,
      answers: [NORTH, note("From the other window")],
      words: "",
      notes: [],
    });
    // The body shows the other window's pick, and holds its words back while the note is typed in.
    at.read(reading([NORTH, note("Bring the chart")]));
    await vi.advanceTimersByTimeAsync(DRAFT_QUIET_MS * 2);
    expect(at.draft).not.toHaveBeenCalled();
    // Words the captain types there after the change arrived are theirs, and go.
    at.read(reading([NORTH, note("Bring the chart and the tide table")]));
    await vi.advanceTimersByTimeAsync(DRAFT_QUIET_MS * 2);
    expect(at.draft).toHaveBeenCalledTimes(1);
    expect(at.draft.mock.calls[0]?.[1]).toEqual({
      since: 2,
      lifecycle: "opening-1",
      answers: [note("Bring the chart and the tide table")],
    });
  });

  // Formal verification, bounded check (INF-5446, docs/card-authoring.md
  // "Unsent picks follow you"): another window's change to a question being
  // typed in shows once focus leaves it only if the captain typed nothing
  // there since it arrived, and a part changed here and not yet sent goes
  // next as the later change; so this window sends the question's words only
  // when the captain typed them, and once focus has left, the home holds
  // what the body shows. Every order of the change (C), typing on (T, only
  // while the field holds focus) and leaving the field (L), each with or
  // without a pause past the quiet window before it, runs on the real
  // `startCardDrafts`; the body follows the bridge's documented rules.
  it("sends a typed question's words only when the captain typed them, in every order of another window's change, typing, pauses and leaving the field", async () => {
    const BEFORE = "Bring the chart";
    const OTHER = "From the other window";
    const TYPED = "Bring the chart and the tide table";
    type Step = "change" | "type" | "leave";
    const orders: Step[][] = [];
    const extend = (order: Step[], left: Step[]) => {
      if (order.includes("change")) orders.push(order);
      for (const step of left) {
        // Typing needs the field's focus, which never comes back once it leaves.
        if (step === "type" && order.includes("leave")) continue;
        extend(
          [...order, step],
          left.filter((other) => other !== step),
        );
      }
    };
    extend([], ["change", "type", "leave"]);
    /** What the rule says, worked out from the order alone. */
    const expected = (order: Step[], pausedBefore: boolean[]) => {
      const change = order.indexOf("change");
      const typed = order.indexOf("type");
      const left = order.indexOf("leave");
      const unsent =
        typed >= 0 && typed < change && !pausedBefore.slice(typed + 1, change + 1).some(Boolean);
      const shown = unsent
        ? TYPED
        : left >= 0 && left < change
          ? OTHER
          : left < 0
            ? typed >= 0
              ? TYPED
              : BEFORE
            : typed > change
              ? TYPED
              : OTHER;
      return { sent: typed >= 0 ? [TYPED] : [], shown, held: left >= 0 ? shown : undefined };
    };
    const failures: string[] = [];
    let cases = 0;
    vi.useFakeTimers();
    try {
      for (const order of orders)
        for (let mask = 0; mask < 2 ** order.length; mask++) {
          cases += 1;
          const pausedBefore = order.map((_, at) => (mask & (2 ** at)) !== 0);
          stubStorage();
          const seed: CardDraft = {
            cardId: "card-1",
            lifecycle: "opening-1",
            revision: 1,
            answers: [SOUTH, note(BEFORE)],
            words: "",
            notes: [],
          };
          const home = draftStandIn([seed]);
          let held = seed;
          // The body as the bridge keeps it (src/shared/plugins/frameFormScript.ts).
          const body = {
            harbour: SOUTH,
            words: BEFORE,
            focused: true,
            waiting: undefined as { words: string; over: string } | undefined,
            posted: JSON.stringify(reading([SOUTH, note(BEFORE)])),
          };
          const at = windowWith([CARD_DRAFTS], undefined, {
            cardAnswers: { "card-1": reading([SOUTH, note(BEFORE)]) },
          });
          const post = () => {
            const now = reading([body.harbour, note(body.words)]);
            if (JSON.stringify(now) === body.posted) return;
            body.posted = JSON.stringify(now);
            at.read(now);
          };
          vi.mocked(fillShownBodies).mockImplementation((_cardId, answers) => {
            for (const answer of answers as FrameAnswer[]) {
              if (answer.name === "harbour") body.harbour = answer;
              if (answer.name !== "crew_note") continue;
              const words = String(answer.values[0] ?? "");
              if (body.focused) body.waiting = { words, over: body.words };
              else {
                body.waiting = undefined;
                body.words = words;
              }
            }
            // The body reads its answers on its own turn, after the window's write.
            queueMicrotask(post);
            return true;
          });
          at.draft.mockImplementation(async (cardId, change) => {
            const answer = home.change(cardId, change);
            held = answer.draft;
            return answer;
          });
          at.live(seed);
          at.stack([{ id: "card-1", lifecycleId: "opening-1" }]);
          await vi.runAllTimersAsync();
          for (const [at_, step] of order.entries()) {
            if (pausedBefore[at_]) await vi.advanceTimersByTimeAsync(DRAFT_QUIET_MS * 2);
            if (step === "change") {
              held = home.elsewhere("card-1", { answers: [NORTH, note(OTHER)] });
              at.live(held);
            } else if (step === "type") {
              body.words = TYPED;
              post();
            } else {
              body.focused = false;
              if (body.waiting && body.waiting.over === body.words) body.words = body.waiting.words;
              body.waiting = undefined;
              post();
            }
            await vi.advanceTimersByTimeAsync(0);
          }
          await vi.advanceTimersByTimeAsync(DRAFT_QUIET_MS * 2);
          const sent = at.draft.mock.calls.flatMap(([, change]) =>
            (change.answers ?? [])
              .filter((answer) => answer.name === "crew_note")
              .map((answer) => answer.values[0]),
          );
          const got = {
            sent,
            shown: body.words,
            held: order.includes("leave")
              ? held.answers.find((answer) => answer.name === "crew_note")?.values[0]
              : undefined,
          };
          const want = expected(order, pausedBefore);
          const steps = order.map((step, at_) => (pausedBefore[at_] ? `pause ${step}` : step));
          if (JSON.stringify(got) !== JSON.stringify(want))
            failures.push(
              `${steps.join(", ")}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`,
            );
          vi.clearAllTimers();
        }
    } finally {
      vi.mocked(fillShownBodies).mockImplementation(() => false);
    }
    expect(failures).toEqual([]);
    // Eight orders of the three steps, each with a pause or none before every step.
    expect(cases).toBe(42);
  });
});
