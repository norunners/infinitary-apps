import * as m from "@shared/i18n/messages.generated";
import type { SidePanelSize } from "@shared/plugins/manifest";
import type React from "react";
import { IconButton, PanelExpandChevron, StatusDot } from "../design";

export type SidePanelChromeProps = {
  id: string;
  title: string;
  /** The contributing plugin's name; `null` for the host's own panels. */
  attribution: string | null;
  size: SidePanelSize;
  /** Reads newest last: a body squeezed below its content shows the end. */
  newestLast?: boolean;
  placementY: "top" | "bottom";
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /**
   * Work in flight on this panel: a busy dot beside the title, a Tab stop
   * whose words show on rest (docs/keyboard.md, "Facts shown on rest").
   */
  running?: boolean;
  /**
   * What the host knows about the panel that its code cannot say: one small
   * mark right after the title, centred on its letters, open and folded
   * (design skill Panel.prompt.md, "The status mark").
   */
  status?: React.ReactNode;
  /** Header-inline summary, shown only while collapsed. */
  compact?: React.ReactNode;
  /**
   * The summary is a line that takes the title's place while it shows
   * (`PanelSummaryLine`): the title steps aside, the section keeps its name.
   */
  compactReplacesTitle?: boolean;
  headerAction?: React.ReactNode;
  /** A control beside the chevron in both states, after the header action and the compact summary. */
  headerTool?: React.ReactNode;
  /**
   * Off its rail while its own code says so: drawn nowhere, its body still
   * mounted so its page runs on (a panel whose presence is its code's).
   */
  hidden?: boolean;
  offRail?: boolean;
  folded?: boolean;
  /** Folded only because its rail ends above the input, or is drawn as headers only for lack of room there (`heldByLift`, ./railRoom.ts). */
  held?: boolean;
  /** The body stays mounted, out of sight, while collapsed: its page keeps running. */
  keepBody?: boolean;
  /**
   * The header as the panel's handle (design skill Panel.prompt.md,
   * "Moving a panel"): a press that may pick the panel up, and the keys
   * that move it, heard on the header's controls.
   */
  onHeaderPointerDown?: (event: React.PointerEvent<HTMLElement>) => void;
  onHeaderKeyDown?: (event: React.KeyboardEvent<HTMLElement>) => void;
  /** The keys that move the panel, named on its chevron for assistive technology. */
  moveKeys?: string;
  children?: React.ReactNode;
};

/**
 * The host-owned frame around a side panel (D5 rule 4): title, attribution,
 * and collapse are rendered here from manifest data; the plugin's body is
 * placed inside `[data-side-panel-body]` and can style only that region.
 * Sizing rules - the rail width, and how a `fill` panel takes the rail
 * height its siblings leave - live in design/styles.css next to the rail's,
 * keyed on the data attributes set here.
 */
export function SidePanelChrome({
  id,
  title,
  attribution,
  size,
  newestLast = false,
  placementY,
  collapsed,
  onToggleCollapsed,
  running = false,
  status,
  compact,
  compactReplacesTitle = false,
  headerAction,
  headerTool,
  hidden = false,
  offRail = false,
  folded = false,
  held = false,
  keepBody = false,
  onHeaderPointerDown,
  onHeaderKeyDown,
  moveKeys,
  children,
}: SidePanelChromeProps) {
  const showCompact = collapsed && compact != null;
  const showTitle = !(showCompact && compactReplacesTitle);
  // With no maker's name or summary, the title's run takes the header's
  // room, so what follows it sits at the end; a status mark keeps that room
  // after itself, so it stays beside the title.
  const titleTakesRoom = !showCompact && attribution === null;
  return (
    <section
      hidden={hidden}
      data-side-panel={id}
      data-side-panel-off-rail={offRail ? "" : undefined}
      data-side-panel-folded={folded ? "" : undefined}
      data-side-panel-held={held ? "" : undefined}
      data-side-panel-size={size}
      data-side-panel-newest-last={newestLast ? "" : undefined}
      data-side-panel-placement-y={placementY}
      data-side-panel-collapsed={collapsed ? "" : undefined}
      aria-label={title}
      // One of the window's parts F6 moves between (app/regions.ts).
      data-window-region="panel"
      // No fill and no border, so the clip is a plain rectangle: a rounded
      // one cuts the scrollbar and the rows at corners nothing draws.
      style={{
        background: "transparent",
        overflow: "hidden",
        display: hidden ? "none" : "flex",
        flexDirection: "column",
      }}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the header is the panel's drag handle; the keys that move it are heard from its own buttons, the chevron first. */}
      <header
        onPointerDown={onHeaderPointerDown}
        onKeyDown={onHeaderKeyDown}
        data-panel-handle={onHeaderPointerDown ? "" : undefined}
        style={{
          display: "flex",
          alignItems: "center",
          gap: "var(--space-2)",
          padding: "var(--space-2) var(--space-2) var(--space-2) var(--space-4)",
          flexShrink: 0,
        }}
      >
        {showTitle && (
          <span
            style={{
              fontSize: "var(--text-xs)",
              fontWeight: 500,
              letterSpacing: "var(--tracking-label)",
              textTransform: "uppercase",
              color: "var(--fg-2)",
              whiteSpace: "nowrap",
              // Each text run in the header is trimmed to its letters - this
              // uppercase title to its cap height, the rest to their
              // x-height - so the row centres them on the chevron (design
              // skill readme, Type: one line beside a dot or an icon).
              textBox: "trim-both cap alphabetic",
              flex: titleTakesRoom && status == null ? 1 : undefined,
            }}
          >
            {title}
          </span>
        )}
        {status != null && (
          <span
            data-side-panel-status=""
            style={{
              display: "flex",
              alignItems: "center",
              flex: titleTakesRoom ? 1 : undefined,
              minWidth: 0,
            }}
          >
            {status}
          </span>
        )}
        {!collapsed && headerAction}
        {running && (
          <span data-side-panel-running="" style={{ display: "inline-flex", flexShrink: 0 }}>
            <StatusDot tone="busy" label={m.panelStillWorking()} focusable />
          </span>
        )}
        {attribution !== null && (
          <span
            data-side-panel-attribution=""
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: "var(--text-xs)",
              color: "var(--fg-3)",
              whiteSpace: "nowrap",
              textBox: "trim-both ex alphabetic",
              overflowX: "clip",
              textOverflow: "ellipsis",
              minWidth: 0,
              // Collapsed with a summary, the maker's name stays beside the
              // title at its own width, and the summary takes the room left.
              flex: showCompact ? "0 1 auto" : 1,
            }}
          >
            {attribution}
          </span>
        )}
        {showCompact && (
          <span
            data-side-panel-compact=""
            style={
              compactReplacesTitle
                ? {
                    display: "flex",
                    alignItems: "center",
                    gap: "var(--space-2)",
                    minWidth: 0,
                    flex: 1,
                  }
                : {
                    fontFamily: "var(--font-mono)",
                    fontSize: "var(--text-xs)",
                    color: "var(--fg-3)",
                    whiteSpace: "nowrap",
                    textBox: "trim-both ex alphabetic",
                    overflowX: "clip",
                    textOverflow: "ellipsis",
                    minWidth: 0,
                    flex: 1,
                    textAlign: "end",
                  }
            }
          >
            {compact}
          </span>
        )}
        {headerTool}
        <IconButton
          label={
            collapsed
              ? folded
                ? m.panelExpandFolded({ title })
                : m.panelExpand({ title })
              : m.panelCollapse({ title })
          }
          size={24}
          data-side-panel-chevron=""
          aria-expanded={!collapsed}
          aria-keyshortcuts={moveKeys}
          onClick={onToggleCollapsed}
          style={{ flexShrink: 0 }}
        >
          <PanelExpandChevron collapsed={collapsed} />
        </IconButton>
      </header>
      {(!collapsed || keepBody) && (
        <div
          data-side-panel-body=""
          hidden={collapsed}
          style={{
            // The body lays out from its end, so a body given less room than its
            // content scrolls to the end and the newest line stays in sight.
            ...(newestLast && !collapsed
              ? { display: "flex", flexDirection: "column-reverse" }
              : {}),
            ...(collapsed ? { display: "none" } : {}),
            padding: "0 var(--space-4) var(--space-4)",
            fontSize: "var(--text-sm)",
            lineHeight: "var(--leading-body)",
            color: "var(--fg-2)",
            minHeight: 0,
            overflowY: "auto",
            // Auto-height content can shrink with a scrollbar's width until
            // overflow disappears, then widen and grow again. Reserve that
            // width at the outer surface; fill panels keep their own sizing.
            scrollbarGutter: size === "content" ? "stable" : undefined,
          }}
        >
          {children}
        </div>
      )}
    </section>
  );
}
