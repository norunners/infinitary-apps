import { CARD_PRESENTATIONS, cardSchema } from "@shared/cards";
import { frameTemplateSchema } from "@shared/plugins/frameDocument";
import { READ_NAMES } from "@shared/reads";
import { APP_PANEL_FOLDERS } from "@shared/surfaces";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useShellStore } from "../../app/store";
import { resetShell, settle } from "../../app/storeTestKit";
import { FramedPanelBody, type FramedPanelContent } from "../../personal/FramedPanelBody";
import { orderSettingsSections, PluginHost, placeSidePanels } from "../host";
import {
  appPanelContent,
  observeTemplate,
  recordTemplate,
  registerBuiltinPlugin,
  registerGatedPanels,
  startGatedPanels,
} from "./index";
import { BUILTIN_PLUGIN_ID, builtinManifest, gatedPluginId, UNGATED_FOLDERS } from "./manifest";

/** A host like the app's: it serves the read catalog and nothing else. */
function appLikeHost() {
  return new PluginHost({ reads: new Set(READ_NAMES) });
}

describe("the built-in plugin", () => {
  it("describes every card presentation, so no derived dress is missing", () => {
    const host = appLikeHost();
    registerBuiltinPlugin(host);
    for (const kind of CARD_PRESENTATIONS) {
      expect(host.cardKinds.get(kind)?.pluginId, kind).toBe(BUILTIN_PLUGIN_ID);
    }
    // The three presentations plus the host-owned task record (P4).
    expect(
      host.cardKinds
        .list()
        .map((entry) => entry.kind)
        .sort(),
    ).toEqual([...CARD_PRESENTATIONS, "task-record"].sort());
  });

  it("dresses the task record as a card the wire never carries (P4)", () => {
    const host = appLikeHost();
    registerBuiltinPlugin(host);
    expect(host.describeCardKind("task-record").chrome).toBe("record");
    // Never persisted, never agent-emitted: the wire schema carries no kind
    // at all (cards/tasks/agents P1), so neither the card store nor
    // emit_card can ever produce one.
    expect(
      cardSchema.safeParse({
        id: "c1",
        kind: "task-record",
        author: "host",
        priority: 1,
        title: "A task",
        meta: "",
        body: "",
        actions: [],
        status: "ready",
        createdAt: 0,
      }).success,
    ).toBe(false);
    const template = recordTemplate("abc123");
    expect(frameTemplateSchema.safeParse(template).success).toBe(true);
    expect(template.html).toContain('data-task-id="abc123"');
    expect(template.script).toBe(recordTemplate("other").script);
    expect(recordTemplate('x"><b>').html).toContain('data-task-id="x&quot;&gt;&lt;b&gt;"');
  });

  it("offers General, Appearance, Panels, Keyboard, Projects, Intelligence, Usage, Secrets, Devices, then the gated Observe tab", () => {
    const host = appLikeHost();
    const remove = registerBuiltinPlugin(host);
    const sections = orderSettingsSections(host.settingsSections.list());
    expect(sections.map((section) => [section.id, section.label, section.width])).toEqual([
      ["general", "General", "wide"],
      ["appearance", "Appearance", "wide"],
      ["panels", "Panels", "wide"],
      ["keyboard", "Keyboard", "wide"],
      ["projects", "Projects", "wide"],
      ["subscriptions", "Intelligence", "wide"],
      ["runbooks", "Runbooks", "wide"],
      ["usage", "Usage", "wide"],
      ["automation", "Automation", "wide"],
      ["integrations", "Integrations", "wide"],
      ["secrets", "Secrets", "wide"],
      ["devices", "Devices", "wide"],
      ["observe", "Observe", "wide"],
    ]);
    expect(sections.find((section) => section.id === "observe")?.enabled).toBeTypeOf("function");
    expect(sections.find((section) => section.id === "devices")?.enabled).toBeTypeOf("function");
    expect(sections.find((section) => section.id === "general")?.enabled).toBeUndefined();
    remove();
    expect(host.settingsSections.list()).toHaveLength(0);
    expect(host.capabilitiesOf(BUILTIN_PLUGIN_ID)).toBeUndefined();
  });

  it("docks the feed on the left rail and Tasks at the bottom right, each an ordinary folder", () => {
    const host = appLikeHost();
    registerBuiltinPlugin(host);
    const placed = placeSidePanels(host.sidePanels.list());
    expect(placed.left.map((panel) => [panel.id, panel.title, panel.size])).toEqual([
      ["activity", "Activity", "content"],
    ]);
    expect(placed.right.map((panel) => [panel.id, panel.title, panel.size])).toEqual([
      ["now", "Tasks", "content"],
    ]);
    expect(placed.left[0]?.preferredPlacement.y).toBe("bottom");
    expect(placed.right[0]?.preferredPlacement.y).toBe("bottom");
    for (const panel of [...placed.left, ...placed.right]) {
      // Bound as a panel added from elsewhere is: drawn in the frame realm
      // from its folder's code in the lib, its cards drawn the same way,
      // speaking for itself on its rail. No template, no field only it sets.
      expect(panel.Body, panel.id).toBe(FramedPanelBody);
      expect(panel.CardBody, panel.id).toBeTypeOf("function");
      expect(panel.frame, panel.id).toBeUndefined();
      expect(panel.source.get(), panel.id).toEqual(
        appPanelContent(APP_PANEL_FOLDERS.find((folder) => folder.id === panel.id) as never),
      );
      expect((panel.source.get() as FramedPanelContent | null)?.code, panel.id).toEqual({
        source: "builtin",
      });
      // The host's own panels carry no attribution: the app never names itself.
      expect(panel.attribution, panel.id).toBeNull();
    }
    // Activity always shows; Tasks says itself whether it does.
    expect(host.sidePanels.get("activity")?.rail).toEqual({ decides: false });
    expect(host.sidePanels.get("now")?.rail).toEqual({ decides: true });
  });

  it("declares exactly the reads its frames subscribe to, and no other grant", () => {
    const declared = builtinManifest.capabilities.reads ?? [];
    expect(builtinManifest.capabilities).toEqual({ reads: declared });
    const host = appLikeHost();
    registerBuiltinPlugin(host);
    expect(host.declaredReads(BUILTIN_PLUGIN_ID)).toEqual(declared);
    // Every read a frame script names, and every read the app's own panel
    // folders declare, is declared - a read it did not declare would be
    // refused by the controller at run time - and every declared read is
    // used by some frame, so the grant is exactly what is used.
    const named = new Set<string>(UNGATED_FOLDERS.flatMap((folder) => folder.manifest.reads ?? []));
    for (const template of [observeTemplate, recordTemplate("t")]) {
      for (const match of (template.script ?? "").matchAll(/bridge\.subscribe\(\s*"([^"]+)"/g)) {
        expect(declared, match[1]).toContain(match[1]);
        named.add(match[1] as string);
      }
    }
    expect([...named].sort()).toEqual([...declared].sort());
    // A host serving no catalog refuses the built-in plugin, as it would any.
    expect(() => registerBuiltinPlugin(new PluginHost())).toThrow(`reads:${declared[0]}`);
  });

  it("registers the Knowledge panel, its card and its command only where its gate is open", () => {
    const shut = appLikeHost();
    registerBuiltinPlugin(shut);
    registerGatedPanels(shut, { knowledge: false });
    expect(shut.sidePanels.get("knowledge")).toBeUndefined();
    expect(shut.capabilitiesOf(gatedPluginId("knowledge"))).toBeUndefined();
    expect(
      shut.sidePanels
        .list()
        .flatMap((panel) => panel.commands ?? [])
        .map((command) => command.id),
    ).not.toContain("open");

    const open = appLikeHost();
    registerBuiltinPlugin(open);
    registerGatedPanels(open, { knowledge: true });
    const knowledge = open.sidePanels.get("knowledge");
    expect(knowledge?.title).toBe("Knowledge");
    expect(knowledge?.attribution).toBeNull();
    expect(knowledge?.preferredPlacement).toEqual({ x: "right", y: "bottom" });
    expect(knowledge?.cardViews).toEqual(["browser"]);
    expect(knowledge?.header?.map((button) => [button.id, button.emits])).toEqual([
      ["open", "browser"],
    ]);
    // Its one command, chosen by name: the app invents no key for it.
    expect(knowledge?.commands?.map((command) => [command.id, command.key])).toEqual([
      ["open", undefined],
    ]);
    expect(knowledge?.source.get()).toEqual(
      appPanelContent(APP_PANEL_FOLDERS.find((folder) => folder.id === "knowledge") as never),
    );
    // Its reads are its own plugin's grant, and the built-in plugin's stay as they were.
    expect([...open.declaredReads(gatedPluginId("knowledge"))].sort()).toEqual([
      "knowledge.collections",
      "knowledge.concepts",
      "knowledge.direction",
      "knowledge.directions",
      "knowledge.entry",
      "knowledge.findings",
      "knowledge.graph",
      // Its task keys link to their tasks (FI3-1271).
      "tasks.board",
      "tasks.search",
    ]);
    expect(open.declaredReads(BUILTIN_PLUGIN_ID)).not.toContain("knowledge.graph");
    // Under Tasks on the right rail.
    expect(placeSidePanels(open.sidePanels.list()).right.map((panel) => panel.id)).toEqual([
      "now",
      "knowledge",
    ]);
  });
});

describe("startGatedPanels reconnect re-asks (INF-9434)", () => {
  let stop: (() => void) | null = null;
  afterEach(() => {
    stop?.();
    stop = null;
    vi.unstubAllGlobals();
    resetShell();
  });

  function stubWindowWithRefusedFirstAsks() {
    const knowledgeEnabled = vi
      .fn<() => Promise<{ enabled: boolean; held: boolean }>>()
      .mockRejectedValueOnce(new Error("home link lost"))
      .mockResolvedValue({ enabled: true, held: true });
    const getRunbooks = vi
      .fn<() => Promise<{ id: string; source: "builtin"; enabled: boolean }[]>>()
      .mockRejectedValueOnce(new Error("home link lost"))
      .mockResolvedValue([{ id: "batches", source: "builtin", enabled: true }]);
    vi.stubGlobal("window", {
      infinitary: {
        knowledge: { enabled: knowledgeEnabled },
        settings: { getRunbooks },
        events: { on: vi.fn(() => () => {}) },
        automation: {
          list: vi.fn(async () => ({ state: "ready", rules: [] })),
          kept: vi.fn(async () => ({ jobs: [] })),
        },
        cards: {
          list: vi.fn(async () => []),
          thread: vi.fn(async (cardId: string) => ({ cardId, messages: [] })),
        },
        releaseNotes: { list: vi.fn(async () => null) },
        tasks: {
          board: vi.fn(async () => ({ seq: 1, at: 0, projects: [], tasks: [], links: [] })),
        },
        app: { firstRun: vi.fn(async () => Promise.reject(new Error("unreadable"))) },
        conversation: { lastTurn: vi.fn(async () => null) },
        devices: { shown: vi.fn(async () => ({ shown: false })) },
        secrets: { shown: vi.fn(async () => ({ shown: false })) },
      },
    });
    return { knowledgeEnabled, getRunbooks };
  }

  it("re-asks Knowledge and Batches when a home window catches up after refused first asks", async () => {
    const { knowledgeEnabled, getRunbooks } = stubWindowWithRefusedFirstAsks();
    useShellStore.setState({ thisMac: { role: "home", left: null } });
    const host = appLikeHost();
    registerBuiltinPlugin(host);

    stop = startGatedPanels(host);
    await settle();
    expect(host.sidePanels.get("knowledge")).toBeUndefined();
    expect(host.sidePanels.get("batches-panel")).toBeUndefined();
    expect(knowledgeEnabled).toHaveBeenCalledTimes(1);
    expect(getRunbooks).toHaveBeenCalledTimes(1);

    useShellStore.getState().applyThisMac({ role: "home", left: null, caughtUp: 1 });
    await settle();
    expect(host.sidePanels.get("knowledge")?.title).toBe("Knowledge");
    expect(host.sidePanels.get("batches-panel")?.title).toBe("Batches");
    expect(knowledgeEnabled).toHaveBeenCalledTimes(2);
    expect(getRunbooks).toHaveBeenCalledTimes(2);

    stop();
    stop = null;
    expect(host.sidePanels.get("knowledge")).toBeUndefined();
    expect(host.sidePanels.get("batches-panel")).toBeUndefined();
    useShellStore.getState().applyThisMac({ role: "home", left: null, caughtUp: 2 });
    await settle();
    expect(knowledgeEnabled).toHaveBeenCalledTimes(2);
    expect(getRunbooks).toHaveBeenCalledTimes(2);
  });

  it("re-asks Knowledge and Batches when a home window regains its link after refused first asks", async () => {
    const { knowledgeEnabled, getRunbooks } = stubWindowWithRefusedFirstAsks();
    useShellStore.setState({ thisMac: { role: "home", left: null } });
    const host = appLikeHost();
    registerBuiltinPlugin(host);

    stop = startGatedPanels(host);
    await settle();
    expect(host.sidePanels.get("knowledge")).toBeUndefined();
    expect(host.sidePanels.get("batches-panel")).toBeUndefined();

    useShellStore.getState().applyThisMac({ role: "home", left: null, linkBack: 1 });
    await settle();
    expect(host.sidePanels.get("knowledge")?.title).toBe("Knowledge");
    expect(host.sidePanels.get("batches-panel")?.title).toBe("Batches");
    expect(knowledgeEnabled).toHaveBeenCalledTimes(2);
    expect(getRunbooks).toHaveBeenCalledTimes(2);

    // Unchanged linkBack does not re-ask either gate.
    useShellStore.getState().applyThisMac({ role: "home", left: null, linkBack: 1 });
    await settle();
    expect(knowledgeEnabled).toHaveBeenCalledTimes(2);
    expect(getRunbooks).toHaveBeenCalledTimes(2);
  });

  // INF-13045: a view's link that drops within its grace stays in reach and
  // only raises linkBack, so a refused first ask left Batches out for good.
  it("re-asks Knowledge and Batches when a view's link comes back while it stays in reach", async () => {
    const { knowledgeEnabled, getRunbooks } = stubWindowWithRefusedFirstAsks();
    const inReach = {
      role: "view" as const,
      // i18n-exempt: a test's stand-in computer name, never drawn for a person
      name: "Studio",
      address: "studio.local",
      joinedAt: 1_000,
      contact: "in-reach" as const,
      readOnly: null,
      heardAt: 1_500,
      caughtUp: 0,
    };
    useShellStore.setState({ thisMac: inReach });
    const host = appLikeHost();
    registerBuiltinPlugin(host);

    stop = startGatedPanels(host);
    await settle();
    expect(host.sidePanels.get("knowledge")).toBeUndefined();
    expect(host.sidePanels.get("batches-panel")).toBeUndefined();

    useShellStore.getState().applyThisMac({ ...inReach, heardAt: 2_000, linkBack: 1 });
    await settle();
    expect(host.sidePanels.get("knowledge")?.title).toBe("Knowledge");
    expect(host.sidePanels.get("batches-panel")?.title).toBe("Batches");
    expect(knowledgeEnabled).toHaveBeenCalledTimes(2);
    expect(getRunbooks).toHaveBeenCalledTimes(2);

    // Hearing from it again with linkBack unchanged asks neither gate.
    useShellStore.getState().applyThisMac({ ...inReach, heardAt: 2_500, linkBack: 1 });
    await settle();
    expect(knowledgeEnabled).toHaveBeenCalledTimes(2);
    expect(getRunbooks).toHaveBeenCalledTimes(2);
  });

  it("keeps re-asking Knowledge and Batches when a view of another computer comes back in reach", async () => {
    const { knowledgeEnabled, getRunbooks } = stubWindowWithRefusedFirstAsks();
    const lost = {
      role: "view" as const,
      // i18n-exempt: a test's stand-in computer name, never drawn for a person
      name: "Studio",
      address: "studio.local",
      joinedAt: 1_000,
      contact: "lost" as const,
      readOnly: null,
      heardAt: 1_500,
      caughtUp: 0,
    };
    useShellStore.setState({ thisMac: lost });
    const host = appLikeHost();
    registerBuiltinPlugin(host);

    stop = startGatedPanels(host);
    await settle();
    expect(host.sidePanels.get("knowledge")).toBeUndefined();
    expect(host.sidePanels.get("batches-panel")).toBeUndefined();

    useShellStore.getState().applyThisMac({ ...lost, contact: "in-reach", heardAt: 2_000 });
    await settle();
    expect(host.sidePanels.get("knowledge")?.title).toBe("Knowledge");
    expect(host.sidePanels.get("batches-panel")?.title).toBe("Batches");
    expect(knowledgeEnabled).toHaveBeenCalledTimes(2);
    expect(getRunbooks).toHaveBeenCalledTimes(2);
  });
});
