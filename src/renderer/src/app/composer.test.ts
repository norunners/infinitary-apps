import { CONVERSE_TEXT_MAX_CHARS, TURN_IMAGES_MAX } from "@shared/cards";
import { FRAME_REFUSAL } from "@shared/connection";
import type { LastTurn } from "@shared/lastTurn";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { MAIN_FILES_KEY, useIntakeStore } from "../attachments/intake";
import { railStore } from "../plugins/railStore";
import { voiceController } from "../voice/voiceController";
import { mainInputHeld } from "./composer";
import { projectFocus } from "./projectFocus";
import { project, showBoard } from "./projectFocusTestKit";
import { useShellStore } from "./store";
import { card, picture, resetShell, viewOfOlderHome } from "./storeTestKit";

vi.mock("../plugins/reads/appExecutor", () =>
  import("./projectFocusTestKit").then((kit) => kit.appExecutorStandIn()),
);

describe("submit visible card id", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetShell();
  });

  it("passes only the shown record task, then only the shown card", async () => {
    const send = vi.fn(async () => ({ ok: true as const }));
    vi.stubGlobal("window", {
      infinitary: { conversation: { send } },
    });
    useShellStore.setState({
      cards: [card({ id: "card-fm-1", status: "ready", title: "Quota", body: "ok" })],
      records: [{ taskId: "task-1" }],
      cardIndex: 0,
      inputText: "how is this going?",
      attachments: [],
      recording: false,
    });
    useShellStore.getState().submit();
    await Promise.resolve();
    expect(send).toHaveBeenCalledWith({
      text: "how is this going?",
      images: undefined,
      visibleCardId: undefined,
      taskId: "task-1",
    });
    useShellStore.getState().focusCard("card-fm-1");
    useShellStore.getState().setInputText("and this?");
    useShellStore.getState().submit();
    expect(send).toHaveBeenLastCalledWith({
      text: "and this?",
      images: undefined,
      visibleCardId: "card-fm-1",
      taskId: undefined,
    });
  });
});

// INF-6860, the captain's "are you aware of the project filter i set at the top of the
// desktop app?": every main-box message says the window's filter, All projects included.
describe("the project filter on a message", () => {
  const SITE = project("project-site", "SITE", "Website");
  const APP = project("project-app", "APP", "Mobile app");
  // The window starts reading the focus as it opens (store.ts); a test starts it here.
  beforeEach(() => projectFocus.subscribe(() => {}));
  afterEach(() => {
    railStore.reset();
    showBoard([]);
    vi.unstubAllGlobals();
    resetShell();
  });

  function send(words: string) {
    const sent = vi.fn(async (_turn: unknown) => ({ ok: true as const }));
    vi.stubGlobal("window", {
      infinitary: { conversation: { send: sent }, settings: { setLayout: async () => ({}) } },
    });
    useShellStore.setState({ cards: [], records: [], inputText: words, attachments: [] });
    useShellStore.getState().submit();
    return sent;
  }

  it("names the project picked on the pill", () => {
    showBoard([SITE, APP]);
    railStore.focusProject("project-site");
    expect(send("fix the login bug")).toHaveBeenCalledWith(
      expect.objectContaining({ text: "fix the login bug", focusedProjectId: "project-site" }),
    );
  });

  it("says All projects while the pill shows with nothing picked", () => {
    showBoard([SITE, APP]);
    const sent = send("what's waiting on me?");
    expect(sent).toHaveBeenCalledWith(
      expect.objectContaining({ text: "what's waiting on me?", allProjects: true }),
    );
    expect(sent.mock.calls[0]?.[0]).not.toHaveProperty("focusedProjectId");
  });

  it("says no filter while one project leaves nothing to pick", () => {
    showBoard([SITE]);
    railStore.focusProject("project-site");
    expect(send("fix the login bug")).toHaveBeenCalledWith("fix the login bug");
  });
});

// INF-4012 piece 2: two versions apart, the first mate there still hears this window's plain
// words, without the hints about what is on screen, and nothing with pictures leaves.
describe("a view reading only", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetShell();
  });

  const reading = {
    role: "view" as const,
    name: "Studio",
    address: "studio.local",
    joinedAt: 1_000,
    contact: "in-reach" as const,
    readOnly: "older-there" as const,
    heardAt: 2_000,
    caughtUp: 0,
  };

  it("sends plain words to a first mate that hears them, and keeps a turn with pictures", () => {
    const send = vi.fn(async () => ({ ok: true as const }));
    vi.stubGlobal("window", { infinitary: { conversation: { send } } });
    useShellStore.setState({
      thisMac: { ...reading, messagesWhileReading: true },
      cards: [card({ id: "card-fm-1", status: "ready", title: "Quota", body: "ok" })],
      cardIndex: 0,
      inputText: "merge the harbour fix",
      attachments: [],
      recording: false,
    });
    useShellStore.getState().submit();
    expect(send).toHaveBeenCalledWith("merge the harbour fix");
    expect(useShellStore.getState().composerNotice).toBeNull();

    useShellStore.setState({ inputText: "and this one", attachments: [picture("a.png")] });
    useShellStore.getState().submit();
    expect(send).toHaveBeenCalledTimes(1);
    expect(useShellStore.getState().composerNotice).toBe("words-only");
    expect(useShellStore.getState().inputText).toBe("and this one");
  });

  it("sends nothing to a first mate that does not hear them", () => {
    const send = vi.fn(async () => ({ ok: true as const }));
    vi.stubGlobal("window", { infinitary: { conversation: { send } } });
    useShellStore.setState({ thisMac: reading, inputText: "merge it", attachments: [] });
    useShellStore.getState().submit();
    expect(send).not.toHaveBeenCalled();
    expect(useShellStore.getState().composerNotice).toBe("away");
    expect(useShellStore.getState().inputText).toBe("merge it");
  });
});

describe("never lose a draft", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetShell();
  });

  it("puts a rejected turn's words and pictures back in an empty composer", async () => {
    const send = vi.fn(async () => Promise.reject(new Error("malformed request")));
    vi.stubGlobal("window", { infinitary: { conversation: { send } } });
    useShellStore.setState({ inputText: "look at this", attachments: [picture("a")] });

    useShellStore.getState().submit();
    expect(useShellStore.getState().inputText).toBe("");
    await vi.waitFor(() => expect(useShellStore.getState().composerNotice).toBe("not-sent"));

    const state = useShellStore.getState();
    expect(state.inputText).toBe("look at this");
    expect(state.attachments.map((a) => a.id)).toEqual(["a"]);
  });

  // INF-8051's review: the window's measure leaves out the request's envelope, so the link
  // can still refuse a message as too long for one frame; the box then says why.
  it("puts back a turn the link refused as too long for one frame, saying why", async () => {
    const send = vi.fn(async () =>
      Promise.reject(
        new Error(`Error invoking remote method 'inf:converse': Error: ${FRAME_REFUSAL}`),
      ),
    );
    vi.stubGlobal("window", { infinitary: { conversation: { send } } });
    useShellStore.setState({ inputText: "every screen", attachments: [picture("a")] });

    useShellStore.getState().submit();
    await vi.waitFor(() =>
      expect(useShellStore.getState().composerNotice).toBe("too-large-for-home"),
    );

    const state = useShellStore.getState();
    expect(state.inputText).toBe("every screen");
    expect(state.attachments.map((a) => a.id)).toEqual(["a"]);
  });

  it("never overwrites a newer draft; the unsent turn waits in the recall slot", async () => {
    let reject: (reason: Error) => void = () => {};
    const send = vi.fn(
      () =>
        new Promise<never>((_resolve, rejectSend) => {
          reject = rejectSend;
        }),
    );
    vi.stubGlobal("window", { infinitary: { conversation: { send } } });
    useShellStore.setState({ inputText: "first thought", attachments: [picture("a")] });

    useShellStore.getState().submit();
    useShellStore.setState({ inputText: "second thought" });
    reject(new Error("the core refused it"));
    await vi.waitFor(() => expect(useShellStore.getState().composerNotice).toBe("not-sent"));

    const state = useShellStore.getState();
    expect(state.inputText).toBe("second thought");
    expect(state.attachments).toEqual([]);
    expect(state.lastSent?.text).toBe("first thought");
    expect(state.lastSent?.attachments.map((a) => a.id)).toEqual(["a"]);
  });

  it("keeps an over-limit draft and sends nothing", () => {
    const send = vi.fn(async () => ({ ok: true as const }));
    vi.stubGlobal("window", { infinitary: { conversation: { send } } });
    const draft = "x".repeat(CONVERSE_TEXT_MAX_CHARS + 1);
    useShellStore.setState({ inputText: draft, attachments: [picture("a")] });

    useShellStore.getState().submit();

    const state = useShellStore.getState();
    expect(send).not.toHaveBeenCalled();
    expect(state.inputText).toBe(draft);
    expect(state.attachments.map((a) => a.id)).toEqual(["a"]);
    expect(state.composerNotice).toBe("too-long");
  });

  it("sends a draft exactly at the limit and clears the notice", () => {
    const send = vi.fn(async () => ({ ok: true as const }));
    vi.stubGlobal("window", { infinitary: { conversation: { send } } });
    const draft = "x".repeat(CONVERSE_TEXT_MAX_CHARS);
    useShellStore.setState({ inputText: `\n\n${draft}  \n`, composerNotice: "too-long" });

    useShellStore.getState().submit();

    expect(send).toHaveBeenCalledWith(draft);
    expect(useShellStore.getState().inputText).toBe("");
    expect(useShellStore.getState().composerNotice).toBeNull();
  });

  // A whole set of pictures in one message (docs/composer.md, "Paste and limits"): a picture is 5 MB at
  // most, and a message takes 25 MB of them together.
  const weighing = (id: string, megabytes: number) => ({
    ...picture(id),
    data: "A".repeat((megabytes * 1024 * 1024 * 4) / 3),
  });

  it("takes nine pictures where the first mate lives, and refuses one past 25 MB together", () => {
    const nine = Array.from({ length: 9 }, (_, i) => weighing(`p${i}`, 2.5));
    useShellStore.getState().attachImages(nine);
    expect(useShellStore.getState().attachments).toHaveLength(9);
    expect(useShellStore.getState().composerNotice).toBeNull();

    // 22.5 MB held: a 3 MB picture goes past 25 MB and is refused, a 2.25 MB one still fits.
    useShellStore.getState().attachImages([weighing("big", 3), weighing("small", 2.25)]);

    const state = useShellStore.getState();
    expect(state.attachments.map((a) => a.id)).toEqual([...nine.map((a) => a.id), "small"]);
    expect(state.composerNotice).toBe("pictures-budget");
  });

  it("takes a whole set from a view whose home's welcome lists it", () => {
    useShellStore.setState({ thisMac: { ...viewOfOlderHome.thisMac, pictureSets: true } });
    useShellStore.getState().attachImages(Array.from({ length: 9 }, (_, i) => picture(`p${i}`)));
    expect(useShellStore.getState().attachments).toHaveLength(9);
    expect(useShellStore.getState().composerNotice).toBeNull();
  });

  it("keeps a message whose home stopped taking a whole set, with its pictures and words", () => {
    const send = vi.fn(async () => ({ ok: true as const }));
    vi.stubGlobal("window", { infinitary: { conversation: { send } } });
    useShellStore.setState({ thisMac: { ...viewOfOlderHome.thisMac, pictureSets: true } });
    useShellStore.getState().attachImages(Array.from({ length: 5 }, (_, i) => picture(`p${i}`)));
    // The link came back to an older home before the send.
    useShellStore.setState(viewOfOlderHome);
    useShellStore.setState({ inputText: "all five" });
    useShellStore.getState().submit();
    expect(send).not.toHaveBeenCalled();
    expect(useShellStore.getState().attachments).toHaveLength(5);
    expect(useShellStore.getState().inputText).toBe("all five");
    expect(useShellStore.getState().composerNotice).toBe("pictures-max");
    vi.unstubAllGlobals();
  });

  // INF-8051's review: a home that takes no message in parts takes one frame, so four
  // pictures and four long pasted files past it are kept in the box with the reason, not sent.
  it("keeps a message past one frame to an older home whole, saying why", () => {
    const send = vi.fn(async () => ({ ok: true as const }));
    vi.stubGlobal("window", { infinitary: { conversation: { send } } });
    useShellStore.setState(viewOfOlderHome);
    const four = Array.from({ length: 4 }, (_, i) => weighing(`p${i}`, 5));
    useShellStore.getState().attachImages(four);
    // A Windows build's log whose lines quote the JSON its tools printed, each quoting the one
    // before: every path and quote in it escaped over and over, so JSON nearly doubles it.
    const entry = { path: "C:\\agent\\_work\\out\\app.log", said: '"done"' };
    let line = JSON.stringify(entry);
    for (let quoted = 0; quoted < 5; quoted += 1) line = JSON.stringify(line);
    line += "\n";
    const pastes = Array.from({ length: 4 }, (_, i) => ({
      id: `log-${i}`,
      name: `build-${i + 1}.log`,
      text: line.repeat(Math.floor((5 * 1024 * 1024) / line.length)),
    }));
    useShellStore.setState({ pastes, inputText: "Every screen and log from the failed build" });
    useShellStore.getState().submit();
    expect(send).not.toHaveBeenCalled();
    const state = useShellStore.getState();
    expect(state.composerNotice).toBe("too-large-for-home");
    expect(state.inputText).toBe("Every screen and log from the failed build");
    expect(state.attachments.map((a) => a.id)).toEqual(four.map((a) => a.id));
    expect(state.pastes).toEqual(pastes);
    // The same message with one log goes in one frame.
    useShellStore.setState({ pastes: pastes.slice(0, 1) });
    useShellStore.getState().submit();
    expect(send).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("refuses a fifth picture from a view whose home is older, and keeps the four", () => {
    useShellStore.setState(viewOfOlderHome);
    useShellStore.getState().attachImages([picture("a"), picture("b"), picture("c")]);
    expect(useShellStore.getState().composerNotice).toBeNull();

    useShellStore.getState().attachImages([picture("d"), picture("e")]);

    const state = useShellStore.getState();
    expect(state.attachments).toHaveLength(TURN_IMAGES_MAX);
    expect(state.attachments.map((a) => a.id)).toEqual(["a", "b", "c", "d"]);
    expect(state.composerNotice).toBe("pictures-max");
  });
});

describe("the multi-line composer", () => {
  const log = Array.from({ length: 240 }, (_, i) => `line ${i + 1}`).join("\n");

  afterEach(() => {
    vi.unstubAllGlobals();
    resetShell();
  });

  it("sends the typed words with their line breaks, then each pasted text after a blank line", () => {
    const send = vi.fn(async () => ({ ok: true as const }));
    vi.stubGlobal("window", { infinitary: { conversation: { send } } });
    useShellStore.setState({ inputText: "\n  why does this fail?\n\nsee below\n" });
    useShellStore.getState().attachPastedText(log);

    useShellStore.getState().submit();

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "  why does this fail?\n\nsee below",
        files: [{ text: log }],
      }),
    );
    const state = useShellStore.getState();
    expect(state.inputText).toBe("");
    expect(state.pastes).toEqual([]);
  });

  it("sends a large paste as a file without counting its text against the typed limit", () => {
    const send = vi.fn(async () => ({ ok: true as const }));
    vi.stubGlobal("window", { infinitary: { conversation: { send } } });
    useShellStore.setState({ inputText: "look" });
    const text = "x".repeat(78438);
    useShellStore.getState().attachPastedText(text);
    useShellStore.getState().submit();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ text: "look", files: [{ text }] }));
    expect(useShellStore.getState().pastes).toEqual([]);
  });
  it("sends a dropped text file by name, and a picture with its name", () => {
    const send = vi.fn(async () => ({ ok: true as const }));
    vi.stubGlobal("window", { infinitary: { conversation: { send } } });
    useShellStore.setState({
      inputText: "see these",
      attachments: [{ ...picture("a"), name: "a.png" }],
    });
    useShellStore.getState().attachPastedText("one\r\ntwo\r\n", "notes.txt");
    expect(useShellStore.getState().pastes[0]).toMatchObject({ name: "notes.txt" });
    useShellStore.getState().submit();
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        files: [{ text: "one\r\ntwo\r\n", name: "notes.txt" }],
        images: [expect.objectContaining({ name: "a.png" })],
      }),
    );
  });

  it("holds a send while a file is still being prepared, and keeps the draft", async () => {
    const send = vi.fn(async () => ({ ok: true as const }));
    vi.stubGlobal("window", { infinitary: { conversation: { send } } });
    useIntakeStore.setState({ pending: { [MAIN_FILES_KEY]: [{ id: "f1", name: "big.csv" }] } });
    try {
      useShellStore.setState({ inputText: "look at big.csv" });
      useShellStore.getState().submit();
      expect(send).not.toHaveBeenCalled();
      expect(useShellStore.getState().inputText).toBe("look at big.csv");
      expect(useShellStore.getState().composerNotice).toBe("files-preparing");
    } finally {
      useIntakeStore.setState({ pending: {} });
    }
  });

  it("refuses oversized and fifth files out loud without changing held files", () => {
    for (let i = 0; i < 4; i++) useShellStore.getState().attachPastedText(log);
    useShellStore.getState().attachPastedText(log);
    expect(useShellStore.getState().pastes).toHaveLength(4);
    expect(useShellStore.getState().composerNotice).toBe("files-max");
    useShellStore.getState().attachPastedText("é".repeat(3 * 1024 * 1024));
    expect(useShellStore.getState().composerNotice).toBe("file-too-big");
    expect(useShellStore.getState().pastes).toHaveLength(4);
  });

  it("brings the last sent turn back, words and chips, only into an empty composer", () => {
    const send = vi.fn(async () => ({ ok: true as const }));
    vi.stubGlobal("window", { infinitary: { conversation: { send } } });
    useShellStore.setState({ inputText: "first\nsecond", attachments: [picture("a")] });
    useShellStore.getState().attachPastedText(log);
    useShellStore.getState().submit();

    useShellStore.setState({ inputText: "a new draft" });
    useShellStore.getState().recallLastSent();
    expect(useShellStore.getState().inputText).toBe("a new draft");

    useShellStore.setState({ inputText: "" });
    useShellStore.getState().recallLastSent();
    const state = useShellStore.getState();
    expect(state.inputText).toBe("first\nsecond");
    expect(state.pastes.map((p) => p.text)).toEqual([log]);
    expect(state.attachments.map((a) => a.id)).toEqual(["a"]);
    expect(state.focusCaret).toEqual({ request: state.focusRequest, at: "first\nsecond".length });
  });

  it("recalls nothing while recording", () => {
    useShellStore.setState({
      recording: true,
      lastSent: { text: "earlier", pastes: [], attachments: [] },
    });
    useShellStore.getState().recallLastSent();
    expect(useShellStore.getState().inputText).toBe("");
  });

  it("puts a rejected turn's pasted text back with its words", async () => {
    const send = vi.fn(async () => Promise.reject(new Error("the core refused it")));
    vi.stubGlobal("window", { infinitary: { conversation: { send } } });
    useShellStore.setState({ inputText: "look at this" });
    useShellStore.getState().attachPastedText(log);

    useShellStore.getState().submit();
    expect(useShellStore.getState().pastes).toEqual([]);
    await vi.waitFor(() => expect(useShellStore.getState().composerNotice).toBe("not-sent"));

    const state = useShellStore.getState();
    expect(state.inputText).toBe("look at this");
    expect(state.pastes.map((p) => p.text)).toEqual([log]);
  });
});

describe("going to the main message", () => {
  const state = () => useShellStore.getState();
  afterEach(resetShell);

  it("asks the input for focus once per press, coming home from Settings first", () => {
    useShellStore.setState({
      view: "home",
      inputText: "ship the fix",
      inputCaret: 4,
      firstRunSettled: true,
    });
    const before = state().focusRequest;
    state().focusMainMessage();
    expect(state()).toMatchObject({ view: "home", focusRequest: before + 1 });
    useShellStore.setState({ view: "settings" });
    state().focusMainMessage();
    // The words and the caret stay as they were: focus alone moves.
    expect(state()).toMatchObject({
      view: "home",
      focusRequest: before + 2,
      inputText: "ship the fix",
      inputCaret: 4,
    });
  });

  it("moves nothing while a recording, the dictation key's pick or a held main input holds the keys", () => {
    const firstRun = { welcomedAt: null, firstTurnAt: null, gateOpen: true };
    for (const holder of [
      { recording: true },
      { pickingDictationKey: true, view: "settings" as const },
      { firstRun, view: "settings" as const },
    ]) {
      useShellStore.setState({ view: "home", firstRunSettled: true, ...holder });
      const { view, focusRequest } = state();
      state().focusMainMessage();
      expect(state()).toMatchObject({ view, focusRequest });
      useShellStore.setState({ recording: false, pickingDictationKey: false, firstRun: null });
    }
  });
});

// The window opens ready to type (docs/first-launch.md): before the first read
// of the gate settles the box takes letters, focus and hold-to-talk, and only
// a send waits for the read.
describe("the main input before the first read of the gate (docs/first-launch.md)", () => {
  const state = () => useShellStore.getState();
  type View = {
    welcomedAt: number | null;
    welcomeState?: "consumed";
    welcomeCardId?: string;
    firstTurnAt: null;
    gateOpen: boolean;
  };
  const view = (gateOpen: boolean): View => ({ welcomedAt: null, firstTurnAt: null, gateOpen });
  let answers: { resolve: (v: View) => void; reject: (e: Error) => void }[];
  let answer!: (typeof answers)[number];
  let fence!: Mock<() => Promise<void>>;
  let send!: Mock<(turn: unknown) => Promise<{ ok: true }>>;

  beforeEach(() => {
    const micAccess = vi.fn(async () => ({ access: "granted" as const }));
    answers = [];
    const firstRun = vi.fn(
      () =>
        new Promise<View>((resolve, reject) => {
          answer = { resolve, reject };
          answers.push(answer);
        }),
    );
    // The window's fence, here with no push left ahead of it.
    fence = vi.fn(async () => {});
    send = vi.fn(async (_turn: unknown) => ({ ok: true as const }));
    vi.stubGlobal("window", {
      infinitary: {
        app: { firstRun, fence },
        voice: { micAccess },
        conversation: { send, lastTurn: async () => null },
      },
    });
    vi.spyOn(voiceController, "start").mockResolvedValue();
    // A launch with everything hold-to-talk needs, but no answer about the gate yet.
    useShellStore.setState({
      view: "home",
      recording: false,
      pickingDictationKey: false,
      dictation: { enabled: true, key: "AltRight" },
      voiceSupported: true,
      voiceModelReady: true,
      firstRun: null,
      firstRunSettled: false,
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetShell();
  });

  /** What a person could do with the main input now: hold-to-talk and the focus key. */
  const tryInput = () => {
    const { focusRequest } = state();
    state().focusMainMessage();
    state().startRecording();
    const took = { recording: state().recording, focused: state().focusRequest > focusRequest };
    useShellStore.setState({ recording: false });
    return took;
  };

  it("takes focus and hold-to-talk while the read is out, and holds them once it says the gate is up", async () => {
    const reading = state().loadFirstRun();
    expect(mainInputHeld(state())).toBe(false);
    expect(tryInput()).toEqual({ recording: true, focused: true });
    answer.resolve(view(true));
    await reading;
    expect(state()).toMatchObject({ firstRunSettled: true, firstRun: { gateOpen: true } });
    expect(mainInputHeld(state())).toBe(true);
    expect(tryInput()).toEqual({ recording: false, focused: false });
  });

  it("keeps a send pressed while the read is out, and sends it once the read opens the input", async () => {
    const reading = state().loadFirstRun();
    useShellStore.setState({ inputText: "hi there" });
    state().submit();
    expect(send).not.toHaveBeenCalled();
    expect(state().inputText).toBe("hi there");
    answer.resolve(view(false));
    await reading;
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("hi there");
    expect(state().inputText).toBe("");
  });

  it("drops a send pressed while the read is out when the gate is up, keeping the words", async () => {
    const reading = state().loadFirstRun();
    useShellStore.setState({ inputText: "hi there" });
    state().submit();
    answer.resolve(view(true));
    await reading;
    expect(send).not.toHaveBeenCalled();
    expect(state().inputText).toBe("hi there");
    // Once setup opens the input, nothing goes until the person sends again.
    const opening = state().loadFirstRun();
    answers[1]?.resolve(view(false));
    await opening;
    expect(send).not.toHaveBeenCalled();
  });

  it("opens once the read says a model can answer", async () => {
    const reading = state().loadFirstRun();
    answer.resolve(view(false));
    await reading;
    expect(mainInputHeld(state())).toBe(false);
    expect(tryInput()).toEqual({ recording: true, focused: true });
  });

  it("opens as before any read when the first read fails, rather than holding for good", async () => {
    const reading = state().loadFirstRun();
    answer.reject(new Error("unreadable"));
    await reading;
    expect(state()).toMatchObject({ firstRunSettled: true, firstRun: null });
    expect(tryInput()).toEqual({ recording: true, focused: true });
  });

  // INF-2494: connecting Claude on the stage, the core published the welcome
  // card and then answered this read, and the window got the answer first.
  // The answer the core gave then, read from that run.
  const welcomed: View = {
    welcomedAt: 1793958008360,
    welcomeState: "consumed",
    welcomeCardId: "card-fm-a5076263-af3c-47e4-ba7a-4d27186e1b86",
    firstTurnAt: null,
    gateOpen: false,
  };

  it("opens only once the pushes sent ahead of the answer have arrived", async () => {
    useShellStore.setState({ firstRun: view(true), firstRunSettled: true });
    let pushesArrived!: () => void;
    fence.mockImplementationOnce(() => new Promise<void>((resolve) => (pushesArrived = resolve)));
    const reading = state().loadFirstRun();
    answer.resolve(welcomed);
    await vi.waitFor(() => expect(fence).toHaveBeenCalledTimes(1));
    // The answer is in, and the welcome's push is still on its way.
    expect(mainInputHeld(state())).toBe(true);
    expect(tryInput()).toEqual({ recording: false, focused: false });
    pushesArrived();
    await reading;
    expect(useShellStore.getState().firstRun).toEqual(welcomed);
    expect(tryInput()).toEqual({ recording: true, focused: true });
  });

  it("keeps a newer answer over an older one still waiting at the fence", async () => {
    useShellStore.setState({ firstRun: view(true), firstRunSettled: true });
    let pushesArrived!: () => void;
    fence.mockImplementationOnce(() => new Promise<void>((resolve) => (pushesArrived = resolve)));
    const older = state().loadFirstRun();
    answers[0]?.resolve(welcomed);
    await vi.waitFor(() => expect(fence).toHaveBeenCalledTimes(1));
    // The subscription went away meanwhile, and the next read says so.
    const newer = state().loadFirstRun();
    answers[1]?.resolve(view(true));
    await newer;
    pushesArrived();
    await older;
    expect(useShellStore.getState().firstRun).toEqual(view(true));
    expect(mainInputHeld(state())).toBe(true);
  });
});

// INF-6763's approved plan, part 2 (docs/composer.md "Recall and a failed
// send"): Up inside the take-back minute marks the draft as replacing the
// newest message, Enter sends the replacement, Esc drops the mark and keeps
// the words, and nothing is marked past the minute or for a failed send.
describe("replacing the last message", () => {
  const sentAt = Date.UTC(2026, 10, 25, 18);
  const conversation = (overrides: Record<string, unknown> = {}) => ({
    send: vi.fn(async () => ({ ok: true as const })),
    lastTurn: vi.fn(
      async (): Promise<LastTurn | null> => ({
        askId: "ask-1",
        sentAt,
        you: "rename the release channel",
        reply: null,
        previous: null,
      }),
    ),
    takeBack: vi.fn(async () => ({ outcome: "stopping" as const })),
    ...overrides,
  });
  const sendFirst = async (c: ReturnType<typeof conversation>) => {
    vi.stubGlobal("window", { infinitary: { conversation: c } });
    useShellStore.setState({ inputText: "rename the release channel" });
    useShellStore.getState().submit();
    await vi.waitFor(() => expect(useShellStore.getState().lastSent?.askId).toBe("ask-1"));
  };
  const state = () => useShellStore.getState();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(sentAt + 5_000);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    resetShell();
  });

  it("marks a recalled newest message inside the minute, and Enter sends it as its replacement", async () => {
    const c = conversation();
    await sendFirst(c);
    state().recallLastSent();
    expect(state().replacing).toBe("ask-1");
    state().setInputText("rename the beta channel instead");
    // A mark already shown stays while the draft is edited past the minute.
    vi.setSystemTime(sentAt + 61_000);
    state().submit();
    expect(c.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: "rename the beta channel instead", replaces: "ask-1" }),
    );
    expect(state().replacing).toBeNull();
  });

  // The review of the desktop take back: the receipt arrives before the
  // send's answer, and the replaced message still draws taken back.
  it("draws the replaced message taken back once the replacement is saved", async () => {
    const c = conversation();
    await sendFirst(c);
    state().recallLastSent();
    state().setInputText("rename the beta channel instead");
    const replaced = {
      askId: "ask-2",
      sentAt: sentAt + 5_000,
      you: "rename the beta channel instead",
      reply: null,
      previous: {
        askId: "ask-1",
        sentAt,
        you: "rename the release channel",
        reply: null,
        takenBack: true as const,
      },
    };
    c.lastTurn.mockResolvedValue(replaced);
    c.send.mockImplementation(async () => {
      state().applyEvent({
        type: "user_turn",
        text: replaced.you,
        askId: replaced.askId,
        sentAt: replaced.sentAt,
      });
      return { ok: true as const };
    });
    state().submit();
    await vi.waitFor(() => expect(state().lastTurn?.previous?.takenBack).toBe(true));
    expect(state().lastSent?.askId).toBe("ask-2");
  });

  it("drops the mark on Esc and keeps the words, which then send as a new message", async () => {
    const c = conversation();
    await sendFirst(c);
    state().recallLastSent();
    expect(state().dropReplacing()).toBe(true);
    expect(state().replacing).toBeNull();
    expect(state().inputText).toBe("rename the release channel");
    // A second Esc finds no mark and does what Esc did before.
    expect(state().dropReplacing()).toBe(false);
    state().submit();
    expect(c.send).toHaveBeenLastCalledWith("rename the release channel");
  });

  it("marks nothing past the minute", async () => {
    await sendFirst(conversation());
    vi.setSystemTime(sentAt + 60_001);
    state().recallLastSent();
    expect(state().inputText).toBe("rename the release channel");
    expect(state().replacing).toBeNull();
  });

  it("marks nothing for a send the core refused", async () => {
    const c = conversation({ send: vi.fn(async () => Promise.reject(new Error("refused"))) });
    vi.stubGlobal("window", { infinitary: { conversation: c } });
    useShellStore.setState({ lastTurn: await c.lastTurn() });
    useShellStore.setState({ inputText: "rename the beta channel" });
    state().submit();
    await vi.waitFor(() => expect(state().composerNotice).toBe("not-sent"));
    useShellStore.setState({ inputText: "" });
    state().recallLastSent();
    expect(state().inputText).toBe("rename the beta channel");
    expect(state().replacing).toBeNull();
  });

  it("takes back the newest message and draws it taken back, but not past the minute", async () => {
    const c = conversation();
    await sendFirst(c);
    await state().takeBackLast();
    expect(c.takeBack).toHaveBeenCalledWith("ask-1");
    expect(state().lastTurn?.takenBack).toBe(true);

    const late = conversation();
    resetShell();
    await sendFirst(late);
    vi.setSystemTime(sentAt + 60_001);
    await state().takeBackLast();
    expect(late.takeBack).not.toHaveBeenCalled();
    expect(state().lastTurn?.takenBack).toBeUndefined();
  });
});
