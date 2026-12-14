import * as m from "@shared/i18n/messages.generated";
import type { FrameEntryRef, HostMessage } from "@shared/plugins/bridge";
import { FRAME_ALLOW, FRAME_SANDBOX } from "@shared/plugins/containment";
import type {
  FrameTemplate,
  FrameTheme,
  FrameMount as Mount,
  PanelFrameConfig,
  PanelModule,
  PanelMountRefusal,
} from "@shared/plugins/frameDocument";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { themeFrameStyle, useThemeColorsDrawn } from "../../app/colorTheme";
import { offerNotTypingKey } from "../../app/focusLanding";
import { fontFrameStyle, useFontsDrawn } from "../../app/fonts";
import { railsFolded } from "../../app/shellLayout";
import { useShellStore } from "../../app/store";
import { reportFrameTyping } from "../../app/typingMarkState";
import { Button } from "../../design";
import { hasShellPainted } from "../../design/reveals";
import { appReadExecutor } from "../reads/appExecutor";
import { onResync } from "../reads/resync";
import { FrameController, type FrameMountSpec } from "./frameController";
import { trackFrame } from "./frameFocus";
import { frameStylesheet, panelStylesheet } from "./frameStylesheet";

/**
 * A template mounted in the frame vehicle (docs/ui-plugins.md, phase 1):
 * the host serves the document over its own scheme, the iframe loads it
 * sandboxed, and this component owns the mount's lifetime and its
 * controller. The template is instantiated once; everything that changes
 * afterwards - data, theme - is pushed over the bridge, never re-rendered
 * into the document.
 *
 * The same component mounts a PANEL in the frame realm (one plugin vehicle,
 * Phase A item 4): given `panel` instead of `template`, the host serves a
 * document that boots the lib's runtime and draws that panel module - the
 * app's own Tasks or Activity, or a panel the captain added - with the
 * panel stylesheet rather than the card-body one. Everything after the
 * mount is the same vehicle: one controller, one bridge, the same checks.
 *
 * `layout: "fill"` sizes the frame to its container (a settings section);
 * `layout: "auto"` follows the document's own height as the bridge reports
 * it (a card body).
 */

export const AUTO_MIN_HEIGHT = 48;

export type FramePanelSource = { module: PanelModule; config: PanelFrameConfig };

type MountSource =
  | { template: FrameTemplate; panel?: undefined }
  | { panel: FramePanelSource; template?: undefined };

/**
 * Shown when an armed watchdog tore a wedged panel down (the card body's line,
 * for a panel): the window words it as `m.panelUnresponsiveLine()` where it
 * draws it. This English is what the window tells the crew (a stopped body's
 * `why`, ../panelMounts.ts), which stays English (docs/i18n.md).
 */
export const PANEL_UNRESPONSIVE_LINE = "This panel stopped responding."; // i18n-exempt: served to the crew

/**
 * A hidden page may not answer a ping. The watchdog does not count that as
 * a wedge: the window is hidden (the screen is off), this frame sits in a
 * panel that is collapsed or off its rail, or its rail is folded away under a
 * wide card or the expanded message box. Windows runs a hidden frame's
 * renderer at idle priority, so a busy computer gives it no time to answer
 * (#475). A showing card is watched.
 */
export function frameWatchPaused(frame: HTMLIFrameElement | null): boolean {
  if (document.hidden) return true;
  // A crewmate's build is drawn out of sight, for its capture alone.
  if (frame?.closest("[data-panel-draft]")) return true;
  // A populated task tab is retained but cannot draw while parked.
  if (frame?.closest('[data-stage-entry="parked"]')) return true;
  if (railsFolded() && frame?.closest("[data-rail]")) return true;
  const panel = frame?.closest("[data-side-panel]");
  if (!panel) return false;
  return panel.hasAttribute("hidden") || panel.hasAttribute("data-side-panel-collapsed");
}

/** The window's page as the frame watchdog follows it: hidden, and its word once it shows. */
const windowPage = {
  hidden: () => document.hidden,
  onShown: (listener: () => void) => {
    const changed = () => {
      if (!document.hidden) listener();
    };
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  },
};

/** Why a mount drew nothing: a reason the host typed, or a rejection it did not. */
type MountFailure = PanelMountRefusal | "unexpected";

/** What the panel's place says for each failure, worded when it is shown. */
function mountFailureWords(failure: MountFailure): string {
  switch (failure) {
    case "other-version":
      return m.panelMountOtherVersion();
    case "first-mate-out-of-reach":
      return m.panelMountOutOfReach();
    case "not-served-now":
      return m.panelMountNotServed();
    case "too-large":
      return m.panelMountTooLarge();
    case "no-entry":
      return m.panelMountNoEntry();
    case "too-many-open":
      return m.panelMountTooMany();
    case "unexpected":
      return m.panelMountFailed();
  }
}

/**
 * The failures asking again may clear with nothing else changing; the rest
 * wait for another version or other files, which a returning link or a new
 * panel list mounts anew.
 */
const RETRIED: ReadonlySet<MountFailure> = new Set([
  "unexpected",
  "first-mate-out-of-reach",
  "not-served-now",
  "too-many-open",
]);

export type FrameMountProps = MountSource & {
  title: string;
  spec: FrameMountSpec;
  theme: FrameTheme;
  layout: "fill" | "auto";
  /** Bounds for `auto`: a card body never shrinks under AUTO_MIN_HEIGHT; a strip may. */
  minAutoHeight?: number;
  maxAutoHeight?: number;
  /** Allows a measuring parent to reveal the mount failure instead of waiting for a resize. */
  onMountError?: () => void;
  /**
   * Called once the document reports its initialized positive drawing
   * after host appearance, DOM and fonts are ready. Never on provisional height. The host shows controls that act on the frame's
   * contents only from then on (Rail.tsx).
   */
  onDrawn?: () => void;
  /** Owner captures boot snapshots before asynchronous content arrives. */
  reveal?: boolean;
};

export function useFrameController(
  frameRef: React.RefObject<HTMLIFrameElement | null>,
  spec: FrameMountSpec,
  theme: FrameTheme,
  /**
   * Names the document the iframe is loading (a mount URL). Each new key
   * tells a watchdog-armed controller to expect a document's birth.
   */
  documentKey?: string,
): React.RefObject<FrameController | null> {
  const controllerRef = useRef<FrameController | null>(null);
  const specRef = useRef(spec);
  specRef.current = spec;

  // The controller lives as long as the iframe element. The theme it starts
  // with is the one at attach time; later themes are pushed by the effect
  // below, and the spec is read through a ref so a re-render never
  // re-attaches the listener.
  // biome-ignore lint/correctness/useExhaustiveDependencies: theme is pushed separately; specRef is a ref
  useLayoutEffect(() => {
    let reportFrame: HTMLIFrameElement | null = null;
    const forgetTyping = () => {
      if (reportFrame) reportFrameTyping(reportFrame, undefined);
      reportFrame = null;
    };
    const port = {
      post: (message: HostMessage) => {
        frameRef.current?.contentWindow?.postMessage(message, "*");
      },
    };
    const controller = new FrameController(
      {
        ...specRef.current,
        onKey: (press) => {
          if (document.activeElement === frameRef.current)
            offerNotTypingKey(press, frameRef.current?.name);
        },
        // Wired for every frame, since the controller outlives the spec it
        // started with: a card the stage prepared has no Chat until it is
        // shown in place. A frame with no send of its own still offers the
        // key back, asking nothing, so the main process lets its witness go.
        onSend: (press, asks) => {
          const frame = frameRef.current;
          if (!frame?.name) return;
          const asked =
            asks &&
            document.activeElement === frame &&
            specRef.current.onQuestionSend !== undefined;
          void window.infinitary.keyboard
            .send(press, frame.name, asked)
            .then(({ sent }) => {
              if (sent && frameRef.current === frame) specRef.current.onQuestionSend?.();
            })
            .catch(() => {});
        },
        onAsking: (asking) => specRef.current.onAsking?.(asking),
        onTyping: (typing) => {
          if (typing === undefined) forgetTyping();
          else {
            const frame = frameRef.current;
            if (!frame) return;
            if (frame !== reportFrame) forgetTyping();
            reportFrame = frame;
            reportFrameTyping(frame, typing);
          }
        },
        onAction: (id, value) =>
          specRef.current.onAction(id, value, frameRef.current?.getBoundingClientRect()),
        onResize: (height) => specRef.current.onResize?.(height),
        onDrawn: (height, width, held) => specRef.current.onDrawn?.(height, width, held),
        onBorn: () => specRef.current.onBorn?.(),
        onInteraction: () => specRef.current.onInteraction?.(),
        onLiveChange: () => specRef.current.onLiveChange?.(),
        onLink: (href) => specRef.current.onLink?.(href),
        onDraft: (text) => specRef.current.onDraft?.(text),
        // Only a mount that opens pictures makes them stops for the keyboard.
        ...(specRef.current.onImage
          ? {
              onImage: (index, pictures, _frame, asked) =>
                specRef.current.onImage?.(index, pictures, frameRef.current, asked),
            }
          : {}),
        ...(specRef.current.onDemo
          ? { onDemo: (demo) => specRef.current.onDemo?.(demo, frameRef.current) }
          : {}),
        ...(specRef.current.onLog
          ? { onLog: (log) => specRef.current.onLog?.(log, frameRef.current) }
          : {}),
        // Only a mount that plays sound draws a clip's Listen button.
        ...(specRef.current.onSound
          ? { onSound: (sound) => specRef.current.onSound?.(sound) }
          : {}),
        onTask: (point) => specRef.current.onTask?.(point, frameRef.current),
        onEntry: (id) => specRef.current.onEntry?.(id),
        ...(specRef.current.onEscape ? { onEscape: () => specRef.current.onEscape?.() } : {}),
        ...(specRef.current.onQuestioned
          ? { onQuestioned: (where) => specRef.current.onQuestioned?.(where) }
          : {}),
        ...(specRef.current.onExpand
          ? { onExpand: (index, state) => specRef.current.onExpand?.(index, state) }
          : {}),
        ...(specRef.current.onUnresponsive
          ? { onUnresponsive: () => specRef.current.onUnresponsive?.() }
          : {}),
        onSteady: () => specRef.current.onSteady?.(),
        ...(specRef.current.form
          ? {
              form: {
                fill: () => specRef.current.form?.fill(),
                onAnswers: (answers) => specRef.current.form?.onAnswers(answers),
                onDocumentChange: () => specRef.current.form?.onDocumentChange?.(),
                ...(specRef.current.form.readOnly ? { readOnly: true as const } : {}),
              },
            }
          : {}),
      },
      theme,
      {
        executor: appReadExecutor(),
        fetch: (call) => window.infinitary.plugins.fetch(call),
        // A window viewing another computer that reads everything again
        // missed the store's changes meanwhile (docs/view.md, "A gap").
        store: { ...window.infinitary.plugins.db, onResync },
        data: async (name) => (await window.infinitary.cards.data(name)).data,
        paused: () => frameWatchPaused(frameRef.current),
        page: windowPage,
        askMain: () => window.infinitary.plugins.mainAlive(),
      },
      port,
    );
    controllerRef.current = controller;
    const listener = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      controller.receive(event.data);
    };
    window.addEventListener("message", listener);
    const untrack = trackFrame(frameRef, controller);
    return () => {
      untrack();
      window.removeEventListener("message", listener);
      controller.dispose();
      forgetTyping();
      controllerRef.current = null;
    };
  }, [frameRef]);

  // Compared by content: the host hands a fresh list on every render.
  const revisionOffer = spec.revision?.offerId;
  const revisionStarts = spec.revision?.starts.join(",");
  useLayoutEffect(() => {
    controllerRef.current?.update({
      revision:
        revisionOffer && revisionStarts !== undefined
          ? {
              offerId: revisionOffer,
              starts: revisionStarts ? revisionStarts.split(",").map(Number) : [],
            }
          : undefined,
    });
  }, [revisionOffer, revisionStarts]);

  const readsKey = spec.reads.join(",");
  const viewsKey = (spec.grant?.sql ?? []).join(",");
  useEffect(() => {
    controllerRef.current?.update({
      reads: readsKey ? readsKey.split(",") : [],
      actions: spec.actions,
      grant: { sql: viewsKey ? viewsKey.split(",") : [] },
    });
  }, [readsKey, viewsKey, spec.actions]);

  // A revised body may name other data files: compared by content.
  const dataKey = spec.data ? [...spec.data].join(",") : undefined;
  useEffect(() => {
    controllerRef.current?.update({
      data: dataKey === undefined ? undefined : new Set(dataKey ? dataKey.split(",") : []),
    });
  }, [dataKey]);

  // A color theme changes the colors and keeps the base: it is pushed as the base is.
  const colorsDrawn = useThemeColorsDrawn();
  // biome-ignore lint/correctness/useExhaustiveDependencies: colorsDrawn moves with themeFrameStyle
  useEffect(() => {
    controllerRef.current?.setTheme(theme, themeFrameStyle(theme));
  }, [theme, colorsDrawn]);

  useEffect(() => {
    controllerRef.current?.setState(spec.state);
  }, [spec.state]);

  useEffect(() => {
    controllerRef.current?.setWidth(spec.width, spec.maximized);
  }, [spec.width, spec.maximized]);

  const insetWidth = spec.inset?.width;
  const insetHeight = spec.inset?.height;
  useEffect(() => {
    controllerRef.current?.setInset(
      insetWidth === undefined || insetHeight === undefined
        ? undefined
        : { width: insetWidth, height: insetHeight },
    );
  }, [insetWidth, insetHeight]);

  useEffect(() => {
    controllerRef.current?.setMarkup(spec.markup);
  }, [spec.markup]);

  // Compared by content, like the reads: the card hands a fresh list on every render.
  const taskKeys = spec.taskKeys?.join(" ");
  useEffect(() => {
    controllerRef.current?.setTaskKeys(
      taskKeys === undefined ? undefined : taskKeys.split(" ").filter(Boolean),
    );
  }, [taskKeys]);

  const litKey = spec.litKey ?? null;
  useEffect(() => {
    controllerRef.current?.setLitKey(litKey);
  }, [litKey]);

  // Compared by content too: the references and the words each is read by.
  const entryRefs = spec.entryRefs ? JSON.stringify(spec.entryRefs) : undefined;
  useEffect(() => {
    controllerRef.current?.setEntryRefs(
      entryRefs === undefined ? undefined : (JSON.parse(entryRefs) as FrameEntryRef[]),
    );
  }, [entryRefs]);

  // A layout effect runs in the commit that points the iframe at the new
  // document, before any message task can deliver that document's `ready`,
  // so expecting a birth can never un-ready a document already born.
  useLayoutEffect(() => {
    if (documentKey !== undefined) controllerRef.current?.expectDocument();
    else specRef.current.form?.onDocumentChange?.();
  }, [documentKey]);

  return controllerRef;
}

export function FrameMount({
  title,
  template,
  panel,
  spec,
  theme,
  layout,
  minAutoHeight = AUTO_MIN_HEIGHT,
  maxAutoHeight = 280,
  onMountError,
  onDrawn,
  reveal: revealRequested,
}: FrameMountProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [frameName] = useState(() => crypto.randomUUID());
  const [reveal] = useState(() => revealRequested ?? hasShellPainted());
  const [mount, setMount] = useState<Mount | null>(null);
  const mountRef = useRef<Mount | null>(null);
  mountRef.current = mount;
  const [failure, setFailure] = useState<MountFailure | null>(null);
  const [height, setHeight] = useState(minAutoHeight);
  const [drawnDocument, setDrawnDocument] = useState<string | null>(null);
  // A watchdog-armed mount that stopped answering, and the retry that
  // remounts it: a fresh document, from the same source. The first stop
  // after each start remounts on its own; a second shows Retry (INF-936).
  // A start is the first mount, a Retry, and a page mounted again on its own
  // once it has answered as many pings in a row as a stop misses (INF-3798):
  // that reload worked, so a stop hours later remounts on its own again,
  // while a page that stops again at once is left to Retry.
  const [wedged, setWedged] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const reloadedRef = useRef(false);
  const [steadyDocument, setSteadyDocument] = useState<string | null>(null);
  const onMountErrorRef = useRef(onMountError);
  onMountErrorRef.current = onMountError;
  // A panel source is compared by content: its owner hands a fresh object
  // on every render, and a remount rebuilds the whole document.
  const panelKey = panel ? JSON.stringify(panel) : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by content above
  const panelSource = useMemo(() => panel, [panelKey]);

  // One mount per template: the theme at mount time seeds the served
  // document, and every later theme is pushed over the bridge rather than
  // re-mounting (data never rebuilds the document - the point of the split).
  // The fonts are in the document's stylesheet, so a new font mounts it anew
  // (docs/fonts.md).
  const fontsDrawn = useFontsDrawn();
  // biome-ignore lint/correctness/useExhaustiveDependencies: theme is pushed, not re-mounted; attempt is the retry
  useEffect(() => {
    let active = true;
    let mounted: Mount | null = null;
    setMount(null);
    setFailure(null);
    setWedged(false);
    const request = panelSource
      ? {
          kind: "panel" as const,
          title,
          theme,
          style: `${panelStylesheet(layout === "auto")}\n${fontFrameStyle()}\n${themeFrameStyle(theme)}`,
          panel: panelSource.module,
          config: panelSource.config,
        }
      : {
          title,
          theme,
          style: `${frameStylesheet()}\n${fontFrameStyle()}\n${themeFrameStyle(theme)}`,
          template: template as FrameTemplate,
        };
    void window.infinitary.plugins
      .mountFrame(request)
      .then((result) => {
        if ("refused" in result) {
          if (active) {
            setFailure(result.refused);
            onMountErrorRef.current?.();
          }
          return;
        }
        if (!active) {
          void window.infinitary.plugins.unmountFrame(result.mountId).catch(() => {});
          return;
        }
        mounted = result;
        setMount(result);
      })
      .catch((caught: unknown) => {
        // The rejection's text is the transport's and the main process's
        // English: the log keeps it, and the panel's place says one line.
        console.warn(`"${title}" could not be mounted:`, caught);
        if (active) {
          setFailure("unexpected");
          onMountErrorRef.current?.();
        }
      });
    return () => {
      active = false;
      if (mounted) void window.infinitary.plugins.unmountFrame(mounted.mountId).catch(() => {});
    };
  }, [title, template, panelSource, layout, attempt, fontsDrawn]);

  // A mount refused while the link to the first mate was down, or while the
  // first mate beside this window was on another version around an update,
  // is asked again once the link comes back; a drawn frame stays as it is.
  const linkReturns = useShellStore((state) => state.linkReturns);
  const failedRef = useRef(false);
  failedRef.current = failure !== null;
  useEffect(() => {
    if (linkReturns > 0 && failedRef.current) setAttempt((n) => n + 1);
  }, [linkReturns]);

  useFrameController(
    frameRef,
    {
      ...spec,
      onDrawn: (height, width, held) => {
        if (mount) setDrawnDocument(mount.mountId);
        spec.onDrawn?.(height, width, held);
      },
      onResize: (reported) => {
        // The document viewport is pixel-rounded. Auto-height panel documents
        // leave scrolling to their host; round up so the full fractional
        // content also fits that viewport without clipping its bottom edge.
        setHeight(Math.min(maxAutoHeight, Math.max(minAutoHeight, Math.ceil(reported))));
        spec.onResize?.(reported);
      },
      ...(spec.onUnresponsive
        ? {
            onSteady: () => {
              reloadedRef.current = false;
              if (mount) setSteadyDocument(mount.mountId);
              spec.onSteady?.();
            },
            onUnresponsive: () => {
              // Removing the iframe detaches the wedged document; the browser
              // reaps its dedicated process, and the served document goes too.
              const wedgedMount = mountRef.current;
              if (wedgedMount) {
                void window.infinitary.plugins.unmountFrame(wedgedMount.mountId).catch(() => {});
              }
              if (!reloadedRef.current) {
                reloadedRef.current = true;
                setAttempt((n) => n + 1);
                return;
              }
              setWedged(true);
              spec.onUnresponsive?.();
            },
          }
        : {}),
    },
    theme,
    mount?.url,
  );

  const onDrawnRef = useRef(onDrawn);
  onDrawnRef.current = onDrawn;
  const drawn = mount !== null && drawnDocument === mount.mountId;
  const steady = mount !== null && steadyDocument === mount.mountId;
  useEffect(() => {
    if (drawn) onDrawnRef.current?.();
  }, [drawn]);

  if (wedged) {
    // The card's stopped state, for a panel (design skill Panel.prompt.md).
    return (
      <div
        data-frame-mount-unresponsive=""
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "var(--space-3)",
        }}
      >
        <p style={{ margin: 0, color: "var(--fg-3)", fontSize: "var(--text-sm)" }}>
          {m.panelUnresponsiveLine()}
        </p>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            reloadedRef.current = false;
            setAttempt((n) => n + 1);
          }}
        >
          {m.panelRetry()}
        </Button>
      </div>
    );
  }

  if (failure) {
    return (
      <div
        data-frame-mount-failed={failure}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "var(--space-3)",
          padding: "var(--space-3)",
        }}
      >
        <p style={{ margin: 0, color: "var(--fg-3)", fontSize: "var(--text-sm)" }}>
          {mountFailureWords(failure)}
        </p>
        {RETRIED.has(failure) ? (
          <Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>
            {m.panelRetry()}
          </Button>
        ) : null}
      </div>
    );
  }
  if (!mount)
    return (
      <div data-frame-mount-pending="" style={{ height: layout === "fill" ? "100%" : height }} />
    );
  return (
    <iframe
      ref={frameRef}
      name={frameName}
      title={title}
      sandbox={FRAME_SANDBOX}
      allow={FRAME_ALLOW}
      src={mount.url}
      data-frame-mount={mount.mountId}
      data-frame-drawn={drawn ? "" : undefined}
      data-frame-steady={steady ? "" : undefined}
      data-frame-reveal={reveal ? "" : undefined}
      style={{
        width: "100%",
        height: layout === "fill" ? "100%" : height,
        border: "none",
        display: "block",
        background: "transparent",
        opacity: reveal && !drawn ? 0 : undefined,
      }}
    />
  );
}
