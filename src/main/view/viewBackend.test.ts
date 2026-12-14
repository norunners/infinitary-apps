import { join } from "node:path";
import { CONTRACT_CHANGES } from "@core/connection/contractChanges";
import { dialHome } from "@core/devices/dial";
import type { HomeLinkOptions, HomeLinkState } from "@core/devices/homeLink";
import { JoinedHome } from "@core/devices/joinedHome";
import { ShellPreferencesService } from "@core/preferences/shellPreferences";
import { openInMemoryDatabase } from "@core/storage/db";
import { SettingsStore } from "@core/storage/settingsStore";
import type { UpdateChecker } from "@core/update/updateChecker";
import { withAnythingElse } from "@shared/cards";
import { customApiConnectInputSchema } from "@shared/customApi";
import type { ThisMac } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { PROTOCOL_VERSION } from "@shared/ipc";
import type { OwnList, OwnListRemoval } from "@shared/ownList";
import type { PersonalSnapshot } from "@shared/personal/manifest";
import {
  DEFAULT_AMBIENT_STYLE,
  DEFAULT_SHELL_PREFERENCES,
  type ShellPreferences,
} from "@shared/preferences";
import { afterEach, expect, it, vi } from "vitest";
import type { WebSocket } from "ws";
import { home } from "../../../tests/helpers/connectionHome";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { answerOwnApp, ViewBackend } from "./viewBackend";

const views: ViewBackend[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.dispose();
});

const notUsed = (action: keyof UpdateChecker) => () => {
  throw new Error(`The update checker's ${action} is not used by this test.`);
};

/**
 * This Mac's own update checker, which no test here uses: a test that reaches one of its actions
 * fails saying so. It has no `follow`, `installFollowed` or `unfollow`, like a copy that cannot
 * follow the other Mac's version, because every view's dispose calls `unfollow` when it is there.
 */
const unusedUpdates: UpdateChecker = {
  getStatus: notUsed("getStatus"),
  checkNow: notUsed("checkNow"),
  setChannel: notUsed("setChannel"),
  openReleasePage: notUsed("openReleasePage"),
  install: notUsed("install"),
  later: notUsed("later"),
};

/** A window joined to a stand-in other Mac whose link reads `state` and answers with `invoke`. */
function viewOf(state: () => HomeLinkState, invoke: (...args: never[]) => unknown): ViewBackend {
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir("view-backend-")),
    record: {
      version: 1,
      grant: {
        at: "127.0.0.1:1",
        homeKey: "unused",
        deviceId: "view",
        kind: "view",
        key: "unused",
        cert: "unused",
      },
      name: null,
      joinedAt: 1,
    },
    broadcast: () => {},
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: () => {},
    onRemoved: () => {},
    updates: unusedUpdates,
    link: () => ({
      start: () => {},
      state,
      invoke: invoke as never,
      leave: async () => true,
      close: () => {},
    }),
  });
  views.push(view);
  return view;
}

// Accepted token-command plan forbids silent fixed-key fallback; INF-3508 found
// optional-field stripping at an older home, on both local and work-account routes.
it("refuses command settings before forwarding to an old or unknown home, without changing fixed-key calls", async () => {
  let changes: HomeLinkState["homeChanges"] = null;
  let homeVersion: HomeLinkState["homeVersion"] = null;
  const invoke = vi.fn(async () => ({ listed: [] }));
  const state: HomeLinkState = {
    contact: "in-reach",
    access: "full",
    homeVersion: null,
    homeChanges: null,
    name: null,
    takesWork: null,
    onHomeMac: null,
    heardAt: null,
    removed: false,
  };
  const view = viewOf(() => ({ ...state, homeVersion, homeChanges: changes }), invoke);
  const command = customApiConnectInputSchema.parse({
    label: "Company gateway",
    baseUrl: "https://gateway.example/v1",
    protocol: "anthropic-messages",
    key: "",
    noKey: false,
    headers: [],
    tokenCommand: { command: "company-token --audience claude", refreshSeconds: 300 },
    replaceAccountId: "existing-fixed-key",
    models: [],
    approvedDestination: "https://gateway.example/v1",
    unencryptedLocalApproved: false,
    allowStorageDefault: false,
    storageApproved: false,
  });
  const { tokenCommand: _command, ...fixed } = command;
  fixed.key = "disposable-fixed-key";
  for (const channel of ["inf:accounts:custom:connect", "inf:devices:custom:connect"] as const) {
    const args = (input: unknown) =>
      channel === "inf:accounts:custom:connect" ? [input] : ["work", input];
    // Before the home's welcome, and a home on major 15 that does not name the token command.
    for (const unsupported of [
      { version: null, changes: null },
      { version: "15.0.0", changes: [] },
      { version: "15.0.0", changes: ["font-choice", "sign-in-return"] },
    ]) {
      homeVersion = unsupported.version;
      changes = unsupported.changes;
      invoke.mockClear();
      await expect(view.dispatch(channel, args(command))).rejects.toThrow(
        "before saving a token command",
      );
      expect(invoke).not.toHaveBeenCalled();
      await expect(view.dispatch(channel, args(fixed))).resolves.toEqual({ listed: [] });
      expect(invoke).toHaveBeenCalledWith(channel, args(fixed));
    }
    // A home on major 15 that names it, and every home from major 16 on, which folded the name in.
    for (const supported of [
      { version: "15.0.0", changes: ["custom-token-command"] },
      { version: PROTOCOL_VERSION, changes: [] },
    ]) {
      homeVersion = supported.version;
      changes = supported.changes;
      invoke.mockClear();
      await expect(view.dispatch(channel, args(command))).resolves.toEqual({ listed: [] });
      expect(invoke).toHaveBeenCalledExactlyOnceWith(channel, args(command));
    }
  }
});

// INF-8894's approved plan, part 2: an older home would drop a custom
// connection's allowance reader and save the connection without it.
it("refuses an allowance reader before forwarding to a home that does not list it, without changing calls that carry none", async () => {
  let changes: HomeLinkState["homeChanges"] = null;
  const invoke = vi.fn(async () => ({ listed: [] }));
  const state: HomeLinkState = {
    contact: "in-reach",
    access: "full",
    homeVersion: PROTOCOL_VERSION,
    homeChanges: null,
    name: null,
    takesWork: null,
    onHomeMac: null,
    heardAt: null,
    removed: false,
  };
  const view = viewOf(() => ({ ...state, homeChanges: changes }), invoke);
  const withReader = customApiConnectInputSchema.parse({
    label: "Team hub",
    baseUrl: "https://hub.example/v1",
    protocol: "anthropic-messages",
    key: "",
    noKey: false,
    headers: [],
    tokenCommand: { command: "company-token --audience claude", refreshSeconds: 300 },
    allowanceReader: "~/bin/hub-allowance",
    models: [],
    approvedDestination: "https://hub.example/v1",
    unencryptedLocalApproved: false,
    allowStorageDefault: false,
    storageApproved: false,
  });
  const { allowanceReader: _reader, ...without } = withReader;
  for (const channel of ["inf:accounts:custom:connect", "inf:devices:custom:connect"] as const) {
    const args = (input: unknown) =>
      channel === "inf:accounts:custom:connect" ? [input] : ["work", input];
    for (const older of [null, [], ["custom-token-command"]]) {
      changes = older;
      invoke.mockClear();
      await expect(view.dispatch(channel, args(withReader))).rejects.toThrow(
        "before saving an allowance reader",
      );
      expect(invoke).not.toHaveBeenCalled();
      await expect(view.dispatch(channel, args(without))).resolves.toEqual({ listed: [] });
      expect(invoke).toHaveBeenCalledWith(channel, args(without));
    }
    changes = ["custom-allowance-reader"];
    invoke.mockClear();
    await expect(view.dispatch(channel, args(withReader))).resolves.toEqual({ listed: [] });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(channel, args(withReader));
  }
});

// INF-7970's approved plan, part 1: Settings -> Secrets shows on a window of a first mate
// without `secrets-from-a-view` with one line saying to update it there, and sends nothing.
it("keeps Secrets' requests from a first mate there without the change, and sends them to one with it", async () => {
  let changes: HomeLinkState["homeChanges"] = [];
  const invoke = vi.fn(async () => ({ shown: true, crewOff: false }));
  const state: HomeLinkState = {
    contact: "in-reach",
    access: "full",
    homeVersion: PROTOCOL_VERSION,
    homeChanges: [],
    name: "MacBook Pro",
    takesWork: null,
    onHomeMac: null,
    heardAt: null,
    removed: false,
  };
  const view = viewOf(() => ({ ...state, homeChanges: changes }), invoke);
  expect(view.thisMac()).toMatchObject({ secretsNeedUpdateThere: true });
  await expect(view.dispatch("inf:secrets:shown", [])).resolves.toEqual({ shown: true });
  for (const [channel, args] of [
    ["inf:secrets:view", []],
    [
      "inf:secrets:entry",
      [
        {
          label: "Sentry DSN",
          value: "invented",
          expectedVersion: 0,
          expectedRevision: null,
          environment: "",
        },
      ],
    ],
    ["inf:secrets:action", [{ kind: "delete-history" }]],
    ["inf:secrets:history", []],
  ] as const)
    await expect(view.dispatch(channel, args as never)).rejects.toThrow(
      m.viewSecretsUpdateThere({ mac: "MacBook Pro" }),
    );
  expect(invoke).not.toHaveBeenCalled();

  changes = ["secrets-from-a-view"];
  expect(view.thisMac()).not.toHaveProperty("secretsNeedUpdateThere");
  await expect(view.dispatch("inf:secrets:shown", [])).resolves.toEqual({
    shown: true,
    crewOff: false,
  });
  expect(invoke).toHaveBeenCalledExactlyOnceWith("inf:secrets:shown", []);
});

// INF-3750's option D: the home sends streamed reply pieces and tool starts and ends as `live` frames, and the
// window's crewmate transcript and Observe read them as events, as they did numbered. INF-3851's piece 3 sends the
// computers' readings live too, and the window's computer screens and panels read them as they did numbered.
it("hands a streamed reply piece and a computers' reading the home sent live to this Mac's windows", () => {
  const sent: [string, unknown][] = [];
  let hear: HomeLinkOptions["onLive"];
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir("view-live-")),
    record: {
      version: 1,
      grant: {
        at: "127.0.0.1:1",
        homeKey: "unused",
        deviceId: "view",
        kind: "view",
        key: "unused",
        cert: "unused",
      },
      name: null,
      joinedAt: 1,
    },
    broadcast: (channel, payload) => sent.push([channel, payload]),
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: () => {},
    onRemoved: () => {},
    updates: unusedUpdates,
    link: (options) => {
      hear = options.onLive;
      return {
        start: () => {},
        state: () => ({
          contact: "in-reach",
          access: "full",
          // A home on this major, which has by its version what major 16 folded in.
          homeVersion: PROTOCOL_VERSION,
          homeChanges: [],
          name: null,
          takesWork: null,
          onHomeMac: null,
          heardAt: null,
          removed: false,
        }),
        invoke: (async () => null) as never,
        leave: async () => true,
        close: () => {},
      };
    },
  });
  views.push(view);
  const piece = {
    type: "assistant_delta",
    taskId: "t1",
    text: "The harbour opens at six.",
  } as const;
  hear?.("inf:event", piece);
  const reading = {
    computers: [
      { computerId: null, label: "Mac mini", reading: { status: "unknown", reason: "missing" } },
    ],
  };
  hear?.("inf:computers:resources", reading);
  expect(sent).toEqual([
    ["inf:event", piece],
    ["inf:computers:resources", reading],
  ]);
});

/**
 * A view of another Mac whose saved look - light at 125%, with its panels switch on - answers only
 * when the test says so. Closing the view refuses that answer, as closing the connection refuses
 * every request still waiting.
 */
function viewWithHeldLook() {
  const sent: ShellPreferences[] = [];
  const panels: unknown[] = [];
  let hear: HomeLinkOptions["onPush"] = () => {};
  let answerLook = () => {};
  let refuseLook = (_error: Error) => {};
  const looked = new Promise<void>((resolve, reject) => {
    answerLook = resolve;
    refuseLook = reject;
  });
  // A test that never asks for the look still closes the view; its refusal reaches only askers.
  looked.catch(() => {});
  const saved: ShellPreferences = {
    ...DEFAULT_SHELL_PREFERENCES,
    appearance: { ...DEFAULT_SHELL_PREFERENCES.appearance, theme: "light", size: 125 },
  };
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir("view-look-")),
    record: {
      version: 1,
      grant: {
        at: "127.0.0.1:1",
        homeKey: "unused",
        deviceId: "view",
        kind: "view",
        key: "unused",
        cert: "unused",
      },
      name: null,
      joinedAt: 1,
    },
    broadcast: (channel, payload) => {
      if (channel === "inf:shell:preferences") sent.push(payload as ShellPreferences);
      if (channel === "inf:plugins:personal") panels.push(payload);
    },
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: () => {},
    onRemoved: () => {},
    updates: unusedUpdates,
    link: (options) => {
      hear = options.onPush;
      return {
        start: () => {},
        state: () => ({
          contact: "in-reach",
          access: "full",
          // A home on this major, which has by its version what major 16 folded in.
          homeVersion: PROTOCOL_VERSION,
          homeChanges: [],
          name: null,
          takesWork: null,
          onHomeMac: null,
          heardAt: null,
          removed: false,
        }),
        invoke: (async (channel: string) => {
          if (channel !== "inf:shell:preferences") throw new Error(`Unasked ${channel}`);
          await looked;
          return saved;
        }) as never,
        leave: async () => true,
        close: () => refuseLook(new Error("The connection went mid-request.")),
      };
    },
  });
  views.push(view);
  return {
    view,
    sent,
    saved,
    answerLook,
    /** The other Mac's panels switch, pushed as it changes there. */
    hearPanels: () => hear("inf:shell:preferences", saved, false),
    panels,
    /** The other Mac's panel snapshot, pushed live or replayed on reconnecting. */
    hearSnapshot: (snapshot: PersonalSnapshot, replayed: boolean) =>
      hear("inf:plugins:personal", snapshot, replayed),
  };
}

// docs/runbooks.md, "Panels": a runbook's panel the first mate left off is listed in this Mac's
// window too, while a panel being built there still shows only on its own computer.
it("passes the other Mac's refused runbook panels to this window and keeps its drafts back", () => {
  const { panels, hearSnapshot } = viewWithHeldLook();
  const refused = [
    { id: "desk-reading", runbook: "desk", by: "Reading desk", why: "another panel has that id" },
  ];
  for (const replayed of [false, true])
    hearSnapshot({ extensions: [], drafts: [], refused }, replayed);
  expect(panels).toEqual([
    { extensions: [], refused },
    { extensions: [], refused },
  ]);
});

// docs/view.md, "The switch and the layout": this Mac takes the other Mac's saved look once, and a
// panels switch pushed before that look answers waits for it, so the window is never drawn in the
// catalog's look first. The ordering the merge queue's batch hit, held here so it runs every time.
it("tells a panels switch heard before the other Mac's look answers only after that look", async () => {
  const { sent, saved, answerLook, hearPanels } = viewWithHeldLook();
  hearPanels();
  expect(sent).toEqual([]);
  answerLook();
  await vi.waitFor(() => expect(sent.at(-1)?.panels.enabled).toBe(true));
  expect(sent.map((value) => value.appearance)).toEqual(sent.map(() => saved.appearance));
});

// The review of that fix: a switch still waiting when this view is closed - leaving the other Mac,
// or removed from it - would tell the windows the catalog's look as the look's answer is refused.
it("tells no waiting panels switch once the view is closed", async () => {
  const { view, sent, hearPanels } = viewWithHeldLook();
  hearPanels();
  view.dispose();
  // The refusal's work all runs before the next turn of the event loop.
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(sent).toEqual([]);
});

// INF-5355's review, the captain's skip-replayed-navigation: the first mate pointing the captain's
// window at a task's record or a place in Settings moves the window as it arrives; the same ask a
// welcome sends again after a drop is old and moves nobody, while the rest it sends again still
// reaches the window. A real home's connection numbers and replays them to the view's real link.
it("passes a pointing event on live, and drops one a welcome sends again after a drop", async () => {
  const at = await home();
  const grant = await at.join("view", "MacBook Air");
  const events: unknown[] = [];
  const sockets: WebSocket[] = [];
  const connected = vi.fn();
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir("view-pointing-")),
    onConnected: connected,
    record: { version: 1, grant, name: null, joinedAt: 1 },
    broadcast: (channel, payload) => {
      if (channel === "inf:event") events.push(payload);
    },
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: () => {},
    onRemoved: () => {},
    updates: unusedUpdates,
    dial: async (dialing, reached) => {
      const socket = await dialHome(dialing, { reached });
      sockets.push(socket);
      return socket;
    },
  });
  views.push(view);
  const settings = { type: "settings_shown", section: "devices", item: "mini" } as const;
  const record = { type: "task_record_shown", taskId: "task-1" } as const;
  // Any other event the welcome sends again: its fields are not read here.
  const changed = { type: "task_changed", taskId: "task-1" } as never;
  const heard = (count: number) =>
    expect.poll(() => events.length, { timeout: 4_000, interval: 10 }).toBe(count);
  // A TLS socket can exist before the home handles the hello and starts sending pushes.
  await expect.poll(() => connected.mock.calls.length, { timeout: 4_000, interval: 10 }).toBe(1);
  at.events.emit("inf:event", changed);
  await heard(1);
  // The view's own socket goes; the home numbers what it misses, and the welcome sends it again.
  sockets.at(-1)?.terminate();
  at.events.emit("inf:event", settings);
  at.events.emit("inf:event", record);
  at.events.emit("inf:event", changed);
  await heard(2);
  expect(events).toEqual([changed, changed]);
  // Asked again while in reach, each moves the window as it arrives.
  at.events.emit("inf:event", settings);
  at.events.emit("inf:event", record);
  await heard(4);
  expect(events).toEqual([changed, changed, settings, record]);
});

it("offers Recent tasks cost sorting only when the connected home lists it", async () => {
  for (const supported of [false, true]) {
    const at = await home(supported ? {} : { changes: [] });
    const grant = await at.join("view", "Test computer");
    const connected = vi.fn();
    const view = new ViewBackend({
      joined: new JoinedHome(scratchDir("view-usage-sort-")),
      onConnected: connected,
      record: { version: 1, grant, name: null, joinedAt: 1 },
      broadcast: () => {},
      notifications: { supported: () => false, focused: () => true, show: () => {} },
      onThisMac: () => {},
      onRemoved: () => {},
      updates: unusedUpdates,
    });
    views.push(view);
    await expect.poll(() => connected.mock.calls.length, { timeout: 4000, interval: 10 }).toBe(1);
    const mac = view.thisMac();
    expect(mac.role).toBe("view");
    if (mac.role !== "view") throw new Error("Expected a paired view");
    expect(mac.homeUsageTaskSort === true).toBe(supported);
  }
});

function pressView(
  prefix: string,
  changes: () => HomeLinkState["homeChanges"],
  invoke: ReturnType<typeof vi.fn>,
): ViewBackend {
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir(prefix)),
    record: {
      version: 1,
      grant: {
        at: "127.0.0.1:1",
        homeKey: "unused",
        deviceId: "view",
        kind: "view",
        key: "unused",
        cert: "unused",
      },
      name: null,
      joinedAt: 1,
    },
    broadcast: () => {},
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: () => {},
    onRemoved: () => {},
    updates: unusedUpdates,
    link: () => ({
      start: () => {},
      state: () => ({
        contact: "in-reach",
        access: "full",
        homeVersion: null,
        homeChanges: changes(),
        name: null,
        takesWork: null,
        onHomeMac: null,
        heardAt: null,
        removed: false,
      }),
      invoke: invoke as never,
      leave: async () => true,
      close: () => {},
    }),
  });
  views.push(view);
  return view;
}

// INF-4175: a choice's record names what pressed its button. An older home
// reads the press's submission strictly and would take one naming its input
// as unreadable, so a view leaves the input out there and sends it to a home
// that lists the change.
it("sends what pressed a card's button only to a home that reads it", async () => {
  let changes: HomeLinkState["homeChanges"] = null;
  const invoke = vi.fn(async () => ({}));
  const view = pressView("view-press-input-", () => changes, invoke);
  const pressed = { id: "862e395c997ddf0c7f20cc8187ca2157", offerId: "offer-1" };
  const input = { kind: "pointer", pointer: "mouse" } as const;
  const act = (submission: object) => ["card-1", "start", "chrome", undefined, submission];
  const noteDone = (submission: object) => ["card-1", submission];
  for (const older of [
    null,
    CONTRACT_CHANGES.names.filter((name) => name !== "card-press-input"),
  ]) {
    changes = older;
    invoke.mockClear();
    await view.dispatch("inf:cards:act", act({ ...pressed, input }) as never);
    await view.dispatch("inf:cards:note-done", noteDone({ ...pressed, input }) as never);
    expect(invoke.mock.calls).toEqual([
      ["inf:cards:act", act(pressed)],
      ["inf:cards:note-done", noteDone(pressed)],
    ]);
  }
  changes = [...CONTRACT_CHANGES.names];
  invoke.mockClear();
  await view.dispatch("inf:cards:act", act({ ...pressed, input }) as never);
  await view.dispatch("inf:cards:note-done", noteDone({ ...pressed, input }) as never);
  expect(invoke.mock.calls).toEqual([
    ["inf:cards:act", act({ ...pressed, input })],
    ["inf:cards:note-done", noteDone({ ...pressed, input })],
  ]);
});

// INF-4439: a note's press carries the words left in the card's field. An
// older home refuses that whole request, so a view refuses it first in plain
// words and the field keeps them; it never strips them, which would drop them.
it("refuses a note's press with words before an older home, and sends it to one that reads them", async () => {
  let changes: HomeLinkState["homeChanges"] = null;
  const invoke = vi.fn(async () => ({}));
  const view = pressView("view-note-words-", () => changes, invoke);
  const pressed = { id: "862e395c997ddf0c7f20cc8187ca2157" };
  const words = { answers: withAnythingElse([], "Keep the chart") };
  for (const older of [null, CONTRACT_CHANGES.names.filter((name) => name !== "note-done-words")]) {
    changes = older;
    invoke.mockClear();
    await expect(
      view.dispatch("inf:cards:note-done", ["card-1", pressed, words] as never),
    ).rejects.toThrow("Send them with Chat first");
    await view.dispatch("inf:cards:note-done", ["card-1", pressed] as never);
    expect(invoke.mock.calls).toEqual([["inf:cards:note-done", ["card-1", pressed]]]);
  }
  changes = [...CONTRACT_CHANGES.names];
  invoke.mockClear();
  await view.dispatch("inf:cards:note-done", ["card-1", pressed, words] as never);
  expect(invoke.mock.calls).toEqual([["inf:cards:note-done", ["card-1", pressed, words]]]);
});

// INF-5192: Add project's listing says when it stopped early. A view lists
// through the request that says so only on a home that answers it, and a
// home that does keeps its own refusals - a 401 is never read again through
// the older request.
it("lists a host's projects through the older request only on a home without the change", async () => {
  let changes: HomeLinkState["homeChanges"] = null;
  const project = {
    fullName: "field-team/field-notes",
    cloneUrl: "https://bitbucket.org/field-team/field-notes.git",
    url: null,
    updatedAt: null,
    private: true,
  };
  const invoke = vi.fn(async (channel: string) =>
    channel === "inf:forges:projects" ? [project] : { projects: [project], complete: false },
  );
  const view = pressView("view-projects-listed-", () => changes, invoke);
  for (const older of [
    null,
    CONTRACT_CHANGES.names.filter((name) => name !== "bitbucket-sign-in"),
  ]) {
    changes = older;
    invoke.mockClear();
    expect(await view.dispatch("inf:forges:projects-listed", ["bitbucket.org"])).toEqual({
      projects: [project],
      complete: true,
    });
    expect(invoke.mock.calls).toEqual([["inf:forges:projects", ["bitbucket.org"]]]);
  }
  changes = [...CONTRACT_CHANGES.names];
  invoke.mockClear();
  expect(await view.dispatch("inf:forges:projects-listed", ["bitbucket.org"])).toEqual({
    projects: [project],
    complete: false,
  });
  invoke.mockClear();
  invoke.mockRejectedValueOnce(new Error("Bitbucket answered 401"));
  await expect(view.dispatch("inf:forges:projects-listed", ["bitbucket.org"])).rejects.toThrow(
    "401",
  );
  expect(invoke.mock.calls).toEqual([["inf:forges:projects-listed", ["bitbucket.org"]]]);
});

// INF-4207 piece 2: a window says it is catching up while a replay's missed pushes arrive, and live after.
it("tells the window it replays from the welcome until the replay's last push, and a reload raises its count", () => {
  let link: HomeLinkOptions | undefined;
  const said: { replaying: boolean; caughtUp: number }[] = [];
  const state: HomeLinkState = {
    contact: "in-reach",
    access: "full",
    homeVersion: PROTOCOL_VERSION,
    homeChanges: [],
    name: null,
    takesWork: null,
    onHomeMac: null,
    heardAt: null,
    removed: false,
  };
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir("view-replay-")),
    record: {
      version: 1,
      grant: {
        at: "127.0.0.1:1",
        homeKey: "unused",
        deviceId: "view",
        kind: "view",
        key: "unused",
        cert: "unused",
      },
      name: null,
      joinedAt: 1,
    },
    broadcast: () => {},
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: (thisMac) => {
      if (thisMac.role === "view")
        said.push({ replaying: thisMac.replaying === true, caughtUp: thisMac.caughtUp });
    },
    onRemoved: () => {},
    updates: unusedUpdates,
    link: (options) => {
      link = options;
      return {
        start: () => {},
        state: () => state,
        invoke: (async () => null) as never,
        leave: async () => true,
        close: () => {},
      };
    },
  });
  views.push(view);
  const welcome = (catchUp: "replay" | "reload", missed: number) => {
    link?.onWelcoming?.(catchUp, missed);
    link?.onState?.({ ...state, contact: "in-reach" });
    link?.onCaughtUp?.(catchUp);
  };
  welcome("replay", 2);
  expect(said.at(-1)).toEqual({ replaying: true, caughtUp: 0 });
  link?.onReplayed?.();
  expect(said.at(-1)).toEqual({ replaying: false, caughtUp: 0 });
  const before = said.length;
  welcome("replay", 0);
  expect(said.slice(before).some((entry) => entry.replaying)).toBe(false);
  // A reload is counted in the same word that says the Mac is back.
  const reloading = said.length;
  welcome("reload", 0);
  expect(said.slice(reloading)).toEqual([{ replaying: false, caughtUp: 1 }]);
  // A replay cut short by the connection's end is not said as still arriving.
  welcome("replay", 3);
  link?.onState?.({ ...state, contact: "lost" });
  expect(said.at(-1)).toEqual({ replaying: false, caughtUp: 1 });
});

// INF-5446's review: a card's unsent draft goes by live frames, which no welcome
// replays, so the window reads drafts again at every return of the link - even
// one inside the link's grace, which changes no state.
it("tells the window each return of the link, replayed or not, even one that changes no state", () => {
  let link: HomeLinkOptions | undefined;
  const said: (number | undefined)[] = [];
  const state: HomeLinkState = {
    contact: "in-reach",
    access: "full",
    homeVersion: PROTOCOL_VERSION,
    homeChanges: [],
    name: null,
    takesWork: null,
    onHomeMac: null,
    heardAt: null,
    removed: false,
  };
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir("view-link-back-")),
    record: {
      version: 1,
      grant: {
        at: "127.0.0.1:1",
        homeKey: "unused",
        deviceId: "view",
        kind: "view",
        key: "unused",
        cert: "unused",
      },
      name: null,
      joinedAt: 1,
    },
    broadcast: () => {},
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: (thisMac) => {
      if (thisMac.role === "view") said.push(thisMac.linkBack);
    },
    onRemoved: () => {},
    updates: unusedUpdates,
    link: (options) => {
      link = options;
      return {
        start: () => {},
        state: () => state,
        invoke: (async () => null) as never,
        leave: async () => true,
        close: () => {},
      };
    },
  });
  views.push(view);
  // As the link welcomes: the state is said only when it changed.
  const welcome = (catchUp: "replay" | "reload", stateChanged: boolean) => {
    link?.onWelcoming?.(catchUp, 0);
    if (stateChanged) link?.onState?.(state);
    link?.onCaughtUp?.(catchUp);
  };
  welcome("reload", true);
  expect(said.at(-1)).toBeUndefined();
  welcome("replay", false);
  expect(said.at(-1)).toBe(1);
  const told = said.length;
  welcome("replay", true);
  expect(said.slice(told)).toEqual([2]);
});

// INF-10325's plan, part health-checks-once: a view's cards read what the home takes from
// `ThisMac`, so each welcome says it again, since a home that comes back may be another version.
it("tells the window the card requests its home takes at each welcome, and drops them when an older home comes back", () => {
  let link: HomeLinkOptions | undefined;
  let state: HomeLinkState = {
    contact: "in-reach",
    access: "full",
    homeVersion: PROTOCOL_VERSION,
    homeChanges: CONTRACT_CHANGES.names,
    name: null,
    takesWork: null,
    onHomeMac: null,
    heardAt: null,
    removed: false,
  };
  const said: ThisMac[] = [];
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir("view-card-reads-")),
    record: {
      version: 1,
      grant: {
        at: "127.0.0.1:1",
        homeKey: "unused",
        deviceId: "view",
        kind: "view",
        key: "unused",
        cert: "unused",
      },
      name: null,
      joinedAt: 1,
    },
    broadcast: () => {},
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: (thisMac) => said.push(thisMac),
    onRemoved: () => {},
    updates: unusedUpdates,
    link: (options) => {
      link = options;
      return {
        start: () => {},
        state: () => state,
        invoke: (async () => null) as never,
        leave: async () => true,
        close: () => {},
      };
    },
  });
  views.push(view);
  const reads = (mac: ThisMac | undefined) =>
    mac?.role === "view"
      ? {
          cardAnnotations: mac.cardAnnotations,
          notePlaces: mac.notePlaces,
          choiceAttachments: mac.choiceAttachments,
          crewmateFiles: mac.crewmateFiles,
          seenUpdates: mac.seenUpdates,
          cardDrafts: mac.cardDrafts,
        }
      : undefined;
  link?.onState?.(state);
  expect(reads(said.at(-1))).toEqual({
    cardAnnotations: true,
    notePlaces: true,
    choiceAttachments: true,
    crewmateFiles: true,
    seenUpdates: true,
    cardDrafts: true,
  });
  // The home came back on major 12, listing none of these changes.
  state = { ...state, homeVersion: "12.0.0", homeChanges: [] };
  link?.onState?.(state);
  expect(reads(said.at(-1))).toEqual({
    cardAnnotations: undefined,
    notePlaces: undefined,
    choiceAttachments: undefined,
    crewmateFiles: undefined,
    seenUpdates: undefined,
    cardDrafts: undefined,
  });
});

// INF-4835 piece 3 (captain: "Fold them into one row by itself, keeping the one
// that runs work"): a Mac's window asks its home to fold its row once, and only
// of a home that has the fold.
it("asks the fold once, at the first welcome from a home that lists it", () => {
  let link: HomeLinkOptions | undefined;
  const invoke = vi.fn(async (_channel: string, _args: unknown[]) => null);
  const state: HomeLinkState = {
    contact: "in-reach",
    access: "full",
    homeVersion: PROTOCOL_VERSION,
    homeChanges: [],
    name: null,
    takesWork: null,
    onHomeMac: null,
    heardAt: null,
    removed: false,
  };
  const fold = { into: "work-entry", cert: "cert", signature: "c2lnbmVk" };
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir("view-fold-")),
    record: {
      version: 1,
      grant: {
        at: "127.0.0.1:1",
        homeKey: "unused",
        deviceId: "window-entry",
        kind: "mac",
        key: "unused",
        cert: "unused",
      },
      name: null,
      joinedAt: 1,
    },
    broadcast: () => {},
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: () => {},
    onRemoved: () => {},
    updates: unusedUpdates,
    fold,
    link: (options) => {
      link = options;
      return {
        start: () => {},
        state: () => state,
        invoke: invoke as never,
        leave: async () => true,
        close: () => {},
      };
    },
  });
  views.push(view);
  const folds = () => invoke.mock.calls.filter(([channel]) => channel === "inf:devices:fold");
  link?.onState?.({ ...state, homeChanges: [] });
  expect(folds()).toEqual([]);
  link?.onState?.({ ...state, homeChanges: [...CONTRACT_CHANGES.names] });
  link?.onState?.({ ...state, contact: "lost", homeChanges: [...CONTRACT_CHANGES.names] });
  link?.onState?.({ ...state, homeChanges: [...CONTRACT_CHANGES.names] });
  expect(folds()).toEqual([["inf:devices:fold", [fold]]]);
});

// The captain's words: "when i'm literally working actively on my desktop app, my phone still
// gets push notification". A view on another Mac says when its window is in front and when it
// leaves, again at each welcome since the first mate there forgets it as the connection drops,
// and never to a first mate that does not list the request.
it("tells the first mate there when this Mac's window is in front and when it leaves, again at each welcome", async () => {
  let changes: HomeLinkState["homeChanges"] = null;
  let caughtUp: HomeLinkOptions["onCaughtUp"];
  const invoke = vi.fn(async (_channel: string, _args: unknown[]) => ({ ok: true }));
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir("view-front-")),
    record: {
      version: 1,
      grant: {
        at: "127.0.0.1:1",
        homeKey: "unused",
        deviceId: "view",
        kind: "view",
        key: "unused",
        cert: "unused",
      },
      name: null,
      joinedAt: 1,
    },
    broadcast: () => {},
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: () => {},
    onRemoved: () => {},
    updates: unusedUpdates,
    link: (options) => {
      caughtUp = options.onCaughtUp;
      return {
        start: () => {},
        state: () => ({
          contact: "in-reach",
          access: "full",
          homeVersion: PROTOCOL_VERSION,
          homeChanges: changes,
          name: null,
          takesWork: null,
          onHomeMac: null,
          heardAt: null,
          removed: false,
        }),
        invoke: invoke as never,
        leave: async () => true,
        close: () => {},
      };
    },
  });
  views.push(view);
  const said = () =>
    invoke.mock.calls.filter(([channel]) => channel === "inf:window:front").map(([, args]) => args);

  // Before the first welcome there is nobody to tell; the welcome says it.
  view.front(true);
  expect(said()).toEqual([]);
  changes = [...CONTRACT_CHANGES.names];
  caughtUp?.("reload");
  expect(said()).toEqual([[true]]);
  view.front(false);
  expect(said()).toEqual([[true], [false]]);
  // Out of the front, a welcome says nothing: a first mate that forgot the window counts it out.
  caughtUp?.("replay");
  expect(said()).toEqual([[true], [false]]);
  view.front(true);
  caughtUp?.("replay");
  expect(said()).toEqual([[true], [false], [true], [true]]);

  changes = [];
  view.front(false);
  caughtUp?.("reload");
  expect(said()).toEqual([[true], [false], [true], [true]]);
});

// INF-7038's approved plan, Part 2, with the captain's answers: the phone stays quiet while
// someone is at a computer showing the first mate, and acting on the phone counts as having left
// it. A view says whether someone is at this Mac at each change and again at each welcome, never
// to a first mate that does not list the request, and hears when the captain acted on a phone.
it("tells the first mate there whether someone is at this Mac, again at each welcome, and hears when the captain acted on a phone", async () => {
  let changes: HomeLinkState["homeChanges"] = null;
  let caughtUp: HomeLinkOptions["onCaughtUp"];
  let pushed: HomeLinkOptions["onPush"] | undefined;
  let phoneActs = 0;
  const invoke = vi.fn(async (_channel: string, _args: unknown[]) => ({ ok: true }));
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir("view-someone-here-")),
    record: {
      version: 1,
      grant: {
        at: "127.0.0.1:1",
        homeKey: "unused",
        deviceId: "view",
        kind: "view",
        key: "unused",
        cert: "unused",
      },
      name: null,
      joinedAt: 1,
    },
    broadcast: () => {},
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: () => {},
    onRemoved: () => {},
    updates: unusedUpdates,
    phoneActed: () => {
      phoneActs += 1;
    },
    link: (options) => {
      caughtUp = options.onCaughtUp;
      pushed = options.onPush;
      return {
        start: () => {},
        state: () => ({
          contact: "in-reach",
          access: "full",
          homeVersion: PROTOCOL_VERSION,
          homeChanges: changes,
          name: null,
          takesWork: null,
          onHomeMac: null,
          heardAt: null,
          removed: false,
        }),
        invoke: invoke as never,
        leave: async () => true,
        close: () => {},
      };
    },
  });
  views.push(view);
  const said = () =>
    invoke.mock.calls
      .filter(([channel]) => channel === "inf:window:someone-here")
      .map(([, args]) => args);

  // Before the first welcome there is nobody to tell; the welcome says it.
  view.here(true);
  expect(said()).toEqual([]);
  changes = [...CONTRACT_CHANGES.names];
  caughtUp?.("reload");
  expect(said()).toEqual([[true]]);
  view.here(false);
  expect(said()).toEqual([[true], [false]]);
  caughtUp?.("replay");
  expect(said()).toEqual([[true], [false], [false]]);

  pushed?.("inf:window:captain-on-phone", {}, false);
  expect(phoneActs).toBe(1);
  // A push heard again on a catch-up is not a new act.
  pushed?.("inf:window:captain-on-phone", {}, true);
  expect(phoneActs).toBe(1);

  // A first mate from before the request is not asked.
  changes = CONTRACT_CHANGES.names.filter((name) => name !== "someone-here");
  view.here(true);
  caughtUp?.("reload");
  expect(said()).toEqual([[true], [false], [false]]);
});

// INF-7970's plan, part 1 (docs/secrets.md, "From a window on another computer"): Settings ->
// Secrets on a window follows a change made at the first mate's computer or in another window.
it("hands a Secrets change the first mate pushed to this Mac's windows", () => {
  const sent: string[] = [];
  let pushed: HomeLinkOptions["onPush"] | undefined;
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir("view-secrets-changed-")),
    record: {
      version: 1,
      grant: {
        at: "127.0.0.1:1",
        homeKey: "unused",
        deviceId: "view",
        kind: "view",
        key: "unused",
        cert: "unused",
      },
      name: null,
      joinedAt: 1,
    },
    broadcast: (channel) => sent.push(channel),
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: () => {},
    onRemoved: () => {},
    updates: unusedUpdates,
    link: (options) => {
      pushed = options.onPush;
      return {
        start: () => {},
        state: () => ({
          contact: "in-reach",
          access: "full",
          homeVersion: PROTOCOL_VERSION,
          homeChanges: [...CONTRACT_CHANGES.names],
          name: null,
          takesWork: null,
          onHomeMac: null,
          heardAt: null,
          removed: false,
        }),
        invoke: (async () => null) as never,
        leave: async () => true,
        close: () => {},
      };
    },
  });
  views.push(view);
  pushed?.("inf:secrets:changed", {}, false);
  expect(sent).toContain("inf:secrets:changed");
});

// INF-5326's piece 4 review: a panel in this Mac's window reads this Mac's own
// look (docs/view.md, "The switch and the layout"), which a change here never
// sends to the other Mac, and only the settings the other Mac holds are asked
// of it. The look's change is told to this Mac's windows, which refreshes the read.
it("answers a panel's settings read from this Mac's own look, asking the other Mac only for what it holds", async () => {
  const homeLook: ShellPreferences = DEFAULT_SHELL_PREFERENCES;
  const asked: [string, unknown[]][] = [];
  const told: ShellPreferences[] = [];
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir("view-settings-")),
    record: {
      version: 1,
      grant: {
        at: "127.0.0.1:1",
        homeKey: "unused",
        deviceId: "view",
        kind: "view",
        key: "unused",
        cert: "unused",
      },
      name: null,
      joinedAt: 1,
    },
    broadcast: (channel, payload) => {
      if (channel === "inf:shell:preferences") told.push(payload as ShellPreferences);
    },
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: () => {},
    onRemoved: () => {},
    updates: unusedUpdates,
    link: () => ({
      start: () => {},
      state: () => ({
        contact: "in-reach",
        access: "full",
        homeVersion: PROTOCOL_VERSION,
        homeChanges: [],
        name: null,
        takesWork: null,
        onHomeMac: null,
        heardAt: null,
        removed: false,
      }),
      invoke: (async (channel: string, args: unknown[]) => {
        asked.push([channel, args]);
        if (channel === "inf:shell:preferences") return homeLook;
        if (channel === "inf:settings:current") return { notifications: { enabled: true } };
        throw new Error(`Unasked ${channel}`);
      }) as never,
      leave: async () => true,
      close: () => {},
    }),
  });
  views.push(view);
  const own = {
    ...homeLook.appearance,
    theme: "light" as const,
    ambientMusic: true,
    ambientStyle: "quiet-cove" as const,
    ambientVolume: 25,
  };
  await view.dispatch("inf:settings:appearance:set", [own]);
  expect(told.at(-1)?.appearance).toEqual(own);
  asked.length = 0;
  expect(
    await view.dispatch("inf:settings:current", [["theme", "ambient-music", "notifications"]]),
  ).toEqual({
    theme: { theme: "light" },
    "ambient-music": { on: true, paused: false, style: "quiet-cove", volume: 25 },
    notifications: { enabled: true },
  });
  expect(asked).toEqual([["inf:settings:current", [["notifications"]]]]);
  asked.length = 0;
  expect(await view.dispatch("inf:settings:current", [["theme"]])).toEqual({
    theme: { theme: "light" },
  });
  expect(asked).toEqual([]);
});

// The captain's choice for older devices (`automation-several-times`): a Mac controlling a home
// from before further times of day says to update that home before it previews or saves them,
// and sends a one-time schedule to any home as before.
it("says to update an older home before sending further times, and sends one time as before", async () => {
  let changes: HomeLinkState["homeChanges"] = null;
  const invoke = vi.fn(async () => ({ answered: true }));
  const view = viewOf(
    () => ({
      contact: "in-reach",
      access: "full",
      homeVersion: PROTOCOL_VERSION,
      homeChanges: changes,
      name: null,
      takesWork: null,
      onHomeMac: null,
      heardAt: null,
      removed: false,
    }),
    invoke,
  );
  const once = { kind: "daily", hour: 9, minute: 0, timeZone: "America/Los_Angeles" } as const;
  const several = { ...once, alsoAt: [{ hour: 14, minute: 0 }] };
  const save = (spec: object) => ({ name: "Outside intake", spec, prompt: "Run an intake round." });
  for (const older of [null, [], ["paired-project-edits"]]) {
    changes = older;
    for (const [channel, args] of [
      ["inf:automation:preview", [several]],
      ["inf:automation:save", [save(several)]],
    ] as const)
      await expect(view.dispatch(channel, [...args] as never)).rejects.toThrow(
        "Update Infinitary on the computer where your first mate lives before giving an automation several times a day.",
      );
  }
  expect(invoke).not.toHaveBeenCalled();
  await view.dispatch("inf:automation:save", [save(once)] as never);
  expect(invoke).toHaveBeenCalledExactlyOnceWith("inf:automation:save", [save(once)]);
  changes = ["automation-several-times"];
  invoke.mockClear();
  await view.dispatch("inf:automation:preview", [several] as never);
  expect(invoke).toHaveBeenCalledExactlyOnceWith("inf:automation:preview", [several]);
});

// Review of the typed address (`browser-typed-address`): a home without the change refuses a
// typed address as malformed, so a window controlling it answers with an update line and sends
// nothing, while the task browser's other input still goes there.
it("says to update an older home before a typed address goes there, and sends it to a home that has the change", async () => {
  let changes: HomeLinkState["homeChanges"] = null;
  const invoke = vi.fn(async () => ({ ok: true }));
  const view = viewOf(
    () => ({
      contact: "in-reach",
      access: "full",
      homeVersion: PROTOCOL_VERSION,
      homeChanges: changes,
      name: null,
      takesWork: null,
      onHomeMac: null,
      heardAt: null,
      removed: false,
    }),
    invoke,
  );
  const typed = ["t-1", { kind: "open", url: "example.com" }] as const;
  for (const older of [null, [], ["paired-project-edits"]]) {
    changes = older;
    const answer = await view.dispatch("inf:browser:input", [...typed] as never);
    expect(answer).toMatchObject({ ok: false });
    expect((answer as { text: string }).text).toMatch(
      /^Update Infinitary on .+ before typing an address here\.$/,
    );
  }
  expect(invoke).not.toHaveBeenCalled();
  const key = [
    "t-1",
    { kind: "key", type: "down", key: "Enter", code: "Enter", keyCode: 13, modifiers: 0 },
  ] as const;
  await view.dispatch("inf:browser:input", [...key] as never);
  expect(invoke).toHaveBeenCalledExactlyOnceWith("inf:browser:input", [...key]);
  changes = ["browser-typed-address"];
  invoke.mockClear();
  expect(await view.dispatch("inf:browser:input", [...typed] as never)).toEqual({ ok: true });
  expect(invoke).toHaveBeenCalledExactlyOnceWith("inf:browser:input", [...typed]);
});

// The captain's approved Open over http (INF-8676, part 2; `browser-open-over-http`): a home
// without the change refuses the input as malformed, so a window controlling it answers with an
// update line and sends nothing, while a home that has the change gets it.
it("says to update an older home before Open over http goes there, and sends it to a home that has the change", async () => {
  let changes: HomeLinkState["homeChanges"] = ["browser-typed-address"];
  const invoke = vi.fn(async () => ({ ok: true }));
  const view = viewOf(
    () => ({
      contact: "in-reach",
      access: "full",
      homeVersion: PROTOCOL_VERSION,
      homeChanges: changes,
      name: null,
      takesWork: null,
      onHomeMac: null,
      heardAt: null,
      removed: false,
    }),
    invoke,
  );
  const overHttp = ["t-1", { kind: "http", url: "neverssl.com" }] as const;
  for (const older of [null, [], ["browser-typed-address"]]) {
    changes = older;
    const answer = await view.dispatch("inf:browser:input", [...overHttp] as never);
    expect(answer).toMatchObject({ ok: false });
    expect((answer as { text: string }).text).toMatch(
      /^Update Infinitary on .+ before opening a site over http here\.$/,
    );
  }
  expect(invoke).not.toHaveBeenCalled();
  changes = ["browser-typed-address", "browser-open-over-http"];
  expect(await view.dispatch("inf:browser:input", [...overHttp] as never)).toEqual({ ok: true });
  expect(invoke).toHaveBeenCalledExactlyOnceWith("inf:browser:input", [...overHttp]);
});

// INF-6679: a project's Name and Tags box, changed on a computer that controls the first mate,
// are answered there (docs/view.md, "Settings on a view"); a home without `paired-project-edits`
// refuses both from a view, so the press says to update it instead of sending.
it("sends a project's rename and tag change to a home that has the change, and says to update an older one", async () => {
  let changes: HomeLinkState["homeChanges"] = null;
  const invoke = vi.fn(async () => ({ answered: true }));
  const view = viewOf(
    () => ({
      contact: "in-reach",
      access: "full",
      homeVersion: PROTOCOL_VERSION,
      homeChanges: changes,
      name: null,
      takesWork: null,
      onHomeMac: null,
      heardAt: null,
      removed: false,
    }),
    invoke,
  );
  const asks = [
    ["inf:projects:rename", ["p-1", "Website"]],
    ["inf:projects:tags", [{ op: "add", projectId: "p-1", name: "bug", description: "Broken." }]],
  ] as const;
  for (const older of [null, [], ["tag-check"]]) {
    changes = older;
    for (const [channel, args] of asks)
      await expect(view.dispatch(channel, [...args])).rejects.toThrow(
        "before changing a project's name or tags here",
      );
  }
  expect(invoke).not.toHaveBeenCalled();
  changes = ["paired-project-edits"];
  for (const [channel, args] of asks) {
    invoke.mockClear();
    await expect(view.dispatch(channel, [...args])).resolves.toEqual({ answered: true });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(channel, [...args]);
  }
});

// A message takes a whole set of pictures only from a home that lists the change (docs/composer.md,
// "Paste and limits"): this Mac's window reads it from the welcome there, and keeps four otherwise.
it("tells the window a whole set of pictures may go only while the home's welcome lists it", () => {
  let changes: HomeLinkState["homeChanges"] = null;
  const view = pressView("view-picture-sets-", () => changes, vi.fn());
  expect(view.thisMac()).not.toHaveProperty("pictureSets");
  changes = ["home-reset"];
  expect(view.thisMac()).not.toHaveProperty("pictureSets");
  changes = ["home-reset", "message-picture-sets", "message-file-references"];
  expect(view.thisMac()).toMatchObject({ pictureSets: true, fileReferences: true });
  // A welcome from an older home, after an update there was undone, takes it back.
  changes = [];
  expect(view.thisMac()).not.toHaveProperty("pictureSets");
});

/** A real first mate's look and settings, with the own list as it keeps it, behind a stand-in link. */
function homeKeeping(list: OwnList) {
  const settings = new SettingsStore(openInMemoryDatabase());
  let hear: HomeLinkOptions["onPush"] = () => {};
  const service = new ShellPreferencesService(settings, (channel, payload) => {
    if (channel === "inf:shell:preferences") hear(channel, payload, false);
  });
  service.setOwnList(list);
  const asked: string[] = [];
  const invoke = async (channel: string, args: unknown[]) => {
    asked.push(channel);
    if (channel === "inf:shell:preferences") return service.get();
    if (channel === "inf:settings:own-list:get") return service.ownList();
    if (channel === "inf:settings:own-list:join") return service.joinOwnList(args[0] as OwnList);
    if (channel === "inf:settings:own-list:remove")
      return service.removeOwn(args[0] as OwnListRemoval);
    return null;
  };
  return { service, asked, invoke, listen: (onPush: typeof hear) => (hear = onPush) };
}

/**
 * A view on a computer whose own look already holds `own`, joined to `home`;
 * with `lookDir`, the look is that folder's, which every first mate it keeps shares.
 */
function viewKeeping(
  own: ShellPreferences["appearance"],
  home: ReturnType<typeof homeKeeping>,
  homeChanges: string[],
  dir = scratchDir("view-own-list-"),
  lookDir?: string,
) {
  const joined = new JoinedHome(dir);
  const lookStore = lookDir === undefined ? joined : new JoinedHome(lookDir);
  if (!lookStore.look())
    lookStore.setLook({ appearance: own, layout: DEFAULT_SHELL_PREFERENCES.layout });
  let caughtUp: HomeLinkOptions["onCaughtUp"];
  const view = new ViewBackend({
    joined,
    ...(lookDir === undefined ? {} : { lookStore }),
    record: {
      version: 1,
      grant: {
        at: "127.0.0.1:1",
        homeKey: "unused",
        deviceId: "view",
        kind: "mac",
        key: "unused",
        cert: "unused",
      },
      name: null,
      joinedAt: 1,
    },
    broadcast: () => {},
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: () => {},
    onRemoved: () => {},
    updates: unusedUpdates,
    link: (options) => {
      caughtUp = options.onCaughtUp;
      home.listen(options.onPush);
      return {
        start: () => {},
        state: () => ({
          contact: "in-reach",
          access: "full",
          homeVersion: PROTOCOL_VERSION,
          homeChanges,
          name: null,
          takesWork: null,
          onHomeMac: null,
          heardAt: null,
          removed: false,
        }),
        invoke: home.invoke as never,
        leave: async () => true,
        close: () => {},
      };
    },
  });
  views.push(view);
  const look = async () =>
    (await view.dispatch("inf:settings:appearance:get", [])) as ShellPreferences["appearance"];
  return { view, joined, dir, look, welcome: () => caughtUp?.("reload") };
}

/** Two real own themes, as Settings' Yours shows them. */
const MOSS = {
  id: "own-moss",
  name: "Moss",
  colors: {
    background: "#0d1a10",
    text: "#d8f0dc",
    accent: "#7fe08f",
    hot: "#ffd23d",
    danger: "#ff5a4d",
    captain: "#c79bff",
  },
};
const DUSK = {
  id: "own-dusk",
  name: "Dusk",
  colors: {
    background: "#1a1020",
    text: "#f0e0f8",
    accent: "#ff9ad5",
    hot: "#ffd23d",
    danger: "#ff5a4d",
    captain: "#7fd6ff",
  },
};
const RAIN = {
  id: "own-rain",
  name: "Rain",
  words: "Lo-fi beats with soft rain",
  like: "deep-drift" as const,
  bpm: 72,
};

// INF-9312's approved plan, part 2: on a computer's first connect after the
// update, its own styles and themes join the one list its first mate keeps,
// one with a taken name but different content under a new name, nothing
// dropped; the computer keeps playing and wearing what it did, by id.
it("joins this computer's own styles and themes to the one list once, renaming a taken name it wears", async () => {
  const home = homeKeeping({ styles: [], themes: [MOSS] });
  const theirMoss = { ...MOSS, colors: { ...MOSS.colors, accent: "#52d18a" } };
  const { joined, look, welcome } = viewKeeping(
    {
      ...DEFAULT_SHELL_PREFERENCES.appearance,
      theme: "dark",
      colorTheme: "own-moss",
      ownColorThemes: [theirMoss, DUSK],
      ambientOwnStyles: [RAIN],
      ambientStyle: "own-rain",
    },
    home,
    [...CONTRACT_CHANGES.names],
  );
  welcome();
  await vi.waitFor(() => expect(joined.ownListJoined()).toBe(true));
  const list = {
    styles: [RAIN],
    themes: [MOSS, { ...theirMoss, id: "own-moss-2", name: "Moss 2" }, DUSK],
  };
  expect(home.service.ownList()).toEqual(list);
  expect(await look()).toMatchObject({
    colorTheme: "own-moss-2",
    ambientStyle: "own-rain",
    ownColorThemes: list.themes,
    ambientOwnStyles: list.styles,
  });
  // A later welcome reads the list again and joins nothing more.
  welcome();
  await vi.waitFor(() =>
    expect(home.asked.filter((c) => c.endsWith("own-list:get"))).toHaveLength(1),
  );
  expect(home.asked.filter((channel) => channel.endsWith("own-list:join"))).toHaveLength(1);
  expect(home.service.ownList()).toEqual(list);
});

// The plan, part 2: every window shows the one list and keeps a copy; Remove in Settings on any
// computer takes it off every computer, which then wears its theme's base or plays the default.
it("follows the list's changes there, and Remove here takes one off every computer", async () => {
  const home = homeKeeping({ styles: [RAIN], themes: [MOSS] });
  const own = {
    ...DEFAULT_SHELL_PREFERENCES.appearance,
    theme: "dark" as const,
    colorTheme: "own-moss",
    ambientStyle: "own-rain",
  };
  const { view, dir, look, welcome } = viewKeeping(own, home, [...CONTRACT_CHANGES.names]);
  welcome();
  await vi.waitFor(async () => expect((await look()).ownColorThemes).toEqual([MOSS]));

  // The first mate saves a theme there: this computer's copy follows the look's push.
  home.service.setOwnList({ themes: [MOSS, DUSK] });
  expect((await look()).ownColorThemes).toEqual([MOSS, DUSK]);
  // A window's save carrying an older copy of the list keeps the one heard.
  await view.dispatch("inf:settings:appearance:set", [{ ...(await look()), ownColorThemes: [] }]);
  expect((await look()).ownColorThemes).toEqual([MOSS, DUSK]);

  expect(
    await view.dispatch("inf:settings:own-list:remove", [{ kind: "theme", id: "own-moss" }]),
  ).toEqual({ styles: [RAIN], themes: [DUSK] });
  expect(home.service.ownList().themes).toEqual([DUSK]);
  const after = await look();
  expect(after.theme).toBe("dark");
  expect(after.colorTheme).toBeUndefined();
  await view.dispatch("inf:settings:own-list:remove", [{ kind: "style", id: "own-rain" }]);
  expect((await look()).ambientStyle).toBe(DEFAULT_AMBIENT_STYLE);
  expect(home.service.ownList()).toEqual({ styles: [], themes: [DUSK] });

  // The copy stays on this computer for when the first mate is out of reach.
  expect(new JoinedHome(dir).look()?.appearance.ownColorThemes).toEqual([DUSK]);
});

// INF-9845, from review INF-9815's S3: on a computer that keeps several first mates, a switch to
// one whose list lacked the own theme it wore and the style it played dropped them for good.
it("keeps what it wears and plays through a switch to a first mate whose list lacks it", async () => {
  const studio = homeKeeping({ styles: [], themes: [DUSK] });
  const pro = homeKeeping({ styles: [RAIN], themes: [MOSS] });
  const top = scratchDir("view-several-");
  const own = { ...DEFAULT_SHELL_PREFERENCES.appearance, theme: "dark" as const };
  const changes = [...CONTRACT_CHANGES.names];
  // Studio joined first, in the top folder; MacBook Pro after it, kept apart, and shown.
  const show = async (home: typeof studio, dir: string) => {
    views.at(-1)?.dispose();
    const shown = viewKeeping(own, home, changes, dir, top);
    shown.welcome();
    await vi.waitFor(() => expect(shown.joined.ownListJoined()).toBe(true));
    await vi.waitFor(async () =>
      expect((await shown.look()).ownColorThemes).toEqual(home.service.ownList().themes),
    );
    return shown;
  };
  await show(studio, top);
  const onPro = await show(pro, join(top, "kept", "pro"));
  const wearing = { ...(await onPro.look()), colorTheme: "own-moss", ambientStyle: "own-rain" };
  await onPro.view.dispatch("inf:settings:appearance:set", [wearing]);

  const onStudio = await show(studio, top);
  expect(await onStudio.look()).toMatchObject({
    ownColorThemes: [DUSK],
    colorTheme: "own-moss",
    ambientStyle: "own-rain",
  });
  // A save from Settings on Studio sends the whole look it was served, picks and all.
  await onStudio.view.dispatch("inf:settings:appearance:set", [
    { ...(await onStudio.look()), size: 110 },
  ]);
  const back = await show(pro, join(top, "kept", "pro"));
  expect(await back.look()).toMatchObject({ colorTheme: "own-moss", ambientStyle: "own-rain" });

  // Removed on MacBook Pro while Studio is shown: shown again, it wears Dark and plays Infinitary.
  await show(studio, top);
  pro.service.removeOwn({ kind: "theme", id: "own-moss" });
  pro.service.removeOwn({ kind: "style", id: "own-rain" });
  const removed = await (await show(pro, join(top, "kept", "pro"))).look();
  expect(removed.colorTheme).toBeUndefined();
  expect(removed.ambientStyle).toBe(DEFAULT_AMBIENT_STYLE);
});

// The plan, part 2: a view or first mate from before the change keeps its own list.
it("keeps its own list facing a first mate from before the one list, and removes only here", async () => {
  const home = homeKeeping({ styles: [], themes: [MOSS] });
  const { view, joined, look, welcome } = viewKeeping(
    {
      ...DEFAULT_SHELL_PREFERENCES.appearance,
      theme: "dark",
      colorTheme: "own-dusk",
      ownColorThemes: [DUSK],
    },
    home,
    [],
  );
  welcome();
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(joined.ownListJoined()).toBe(false);
  expect(home.asked.filter((channel) => channel.includes("own-list"))).toEqual([]);
  await view.dispatch("inf:settings:appearance:set", [
    { ...(await look()), ownColorThemes: [DUSK, MOSS] },
  ]);
  expect((await look()).ownColorThemes).toEqual([DUSK, MOSS]);
  expect(
    await view.dispatch("inf:settings:own-list:remove", [{ kind: "theme", id: "own-dusk" }]),
  ).toEqual({ styles: [], themes: [MOSS] });
  expect((await look()).colorTheme).toBeUndefined();
  expect(home.asked.filter((channel) => channel.includes("own-list"))).toEqual([]);
  expect(home.service.ownList().themes).toEqual([MOSS]);
});

// INF-8893 part 2: a view attaches non-text or >5 MB files as chips only while the home's
// welcome lists `message-any-files`; an older home omits `anyFiles` and keeps `file-other-mac`.
it("tells the window any file may go as a chip only while the home's welcome lists message-any-files", () => {
  let changes: HomeLinkState["homeChanges"] = null;
  const view = pressView("view-any-files-", () => changes, vi.fn());
  expect(view.thisMac()).not.toHaveProperty("anyFiles");
  changes = ["home-reset", "message-picture-sets"];
  expect(view.thisMac()).not.toHaveProperty("anyFiles");
  changes = ["home-reset", "message-picture-sets", "message-any-files"];
  expect(view.thisMac()).toMatchObject({ anyFiles: true });
  changes = ["message-picture-sets"];
  expect(view.thisMac()).not.toHaveProperty("anyFiles");
});

// Approved Antigravity work-computer plan, part 2 (`computer-sign-in-another`): a home without
// the change would drop `another` for a work computer's account and use the sign-in already
// there, so a window controlling it says to update the home and sends nothing.
it("says to update an older home before a work computer signs in with another account, and sends it to a home that has the change", async () => {
  let changes: HomeLinkState["homeChanges"] = ["computer-sign-in-channels"];
  const invoke = vi.fn(async () => ({ signInId: "si-1" }));
  const view = viewOf(
    () => ({
      contact: "in-reach",
      access: "full",
      homeVersion: PROTOCOL_VERSION,
      homeChanges: changes,
      name: null,
      takesWork: null,
      onHomeMac: null,
      heardAt: null,
      removed: false,
    }),
    invoke,
  );
  const another = ["acct-agy", { another: true, deviceId: "mini" }] as const;
  await expect(view.dispatch("inf:accounts:sign-in", [...another] as never)).rejects.toThrow(
    /^Update Infinitary on .+ to switch another computer's Google account from here\.$/,
  );
  expect(invoke).not.toHaveBeenCalled();
  changes = ["computer-sign-in-channels", "computer-sign-in-another"];
  await view.dispatch("inf:accounts:sign-in", [...another] as never);
  expect(invoke).toHaveBeenCalledExactlyOnceWith("inf:accounts:sign-in", [...another]);
});

// INF-12012: a Linux package app viewing a home elsewhere installs its own update, and the tick
// beside its password-prompt Install is the yes to updates with no password there too.
it("hands this computer's own install the window's yes to updates with no password", async () => {
  const install = vi.fn(async () => ({ ok: true as const }));
  await answerOwnApp({ ...unusedUpdates, install } as UpdateChecker, "inf:update:install", [
    { allowPasswordFree: true },
  ]);
  expect(install.mock.calls).toEqual([[{ allowPasswordFree: true }]]);
});
