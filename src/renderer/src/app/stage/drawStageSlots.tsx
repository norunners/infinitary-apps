import type { Theme } from "@shared/preferences";
import type { CSSProperties } from "react";
import { ExpandPartContext } from "../../cards/expandPart";
import type { ExpandRequest } from "../../cards/PrototypeBody";
import { StageEntry } from "../../cards/SurfaceReveal";
import { type StageSlots, slotRoles } from "../../cards/stageSlots";
import { type CardFind, CardFindContext } from "../../design/cards/CardFind";
import { type CardSize, CardSizeContext } from "../../design/cards/CardSize";
import { CardPeeks } from "../../design/cards/CardStack";
import type { StackEntry } from "../stack";
import { EntrySurface } from "./EntrySurface";
import type { EntryView } from "./entryView";
import type { StackedCardProps } from "./StackedCard";

/** The shown entry as it was last drawn, kept on the stage while it leaves. */
export type Frozen = {
  entry: StackEntry;
  view: EntryView;
  /** The rectangle it was displayed in at the moment it stopped being shown. */
  rect: { width: number; height: number };
  /** Its corner as it was shown, inert (`heldCorner`). */
  corner?: Lent;
};

/** What the stage lends the shown entry's corner: its size and its finding. */
export type Lent = { size: CardSize | null; find: CardFind | null };

const noop = () => {};
const noAction = () => Promise.resolve();

/**
 * The shown entry's corner, kept for its drawing while it leaves: the same
 * buttons, labels and state, pressing nothing, so the held drawing never
 * changes before the selected entry replaces it (issue #731). The find
 * field stays with the live card; its open state still hides the glass.
 */
export function heldCorner({ size, find }: Lent): Lent {
  return {
    size: size && {
      ...size,
      toggle: noop,
      minimize: size.minimize && { ...size.minimize, run: noop },
      minimizeAll: size.minimizeAll && { ...size.minimizeAll, run: noop },
    },
    find: find && { ...find, start: noop, field: null },
  };
}

/**
 * Where a leaving drawing stays: exactly the box it was shown in, centred
 * where the layer was centred for it, whatever the layer does now.
 */
export function leavingBox(held: Frozen): CSSProperties {
  return {
    position: "absolute",
    top: "50%",
    left: "50%",
    width: held.rect.width,
    height: held.rect.height,
    transform: "translate(-50%, -50%)",
  };
}

/** Return the keyed children directly so slot promotion keeps the same mounted tree. */
export function drawStageSlots({
  stage,
  card,
  warm,
  view,
  candidateView,
  maximized,
  forward,
  departed,
  entrancesReady,
  bootCardId,
  count,
  listView,
  cardSize,
  cardFind,
  openPart,
  theme,
  drawKey,
  markDrawn,
  markHeld,
  markBorn,
  cancelGeometry,
  closeRecord,
  onCardAction,
  openPictures,
  showThread,
  working,
}: {
  stage: StageSlots<Frozen>;
  card: StackEntry | undefined;
  warm: StackEntry | undefined;
  view: EntryView | undefined;
  candidateView: EntryView | undefined;
  maximized: boolean;
  forward: { current: { key: string } | null };
  departed: boolean;
  entrancesReady: boolean;
  bootCardId: string | null;
  count: number;
  listView: boolean;
  cardSize: CardSize | null;
  cardFind: CardFind | null;
  openPart: (open: ExpandRequest, opener: HTMLIFrameElement | null) => void;
  theme: Theme;
  drawKey: (entry: StackEntry, at: EntryView) => string;
  markDrawn: (slot: string, key: string) => void;
  markHeld: (slot: string, key: string, failed: boolean) => void;
  markBorn: (slot: string) => void;
  cancelGeometry: () => void;
  closeRecord: () => void;
  onCardAction: StackedCardProps["onAction"];
  openPictures: StackedCardProps["onPicture"];
  showThread: (open: boolean, byKey: boolean) => void;
  working: (entry: StackEntry) => boolean;
}) {
  return slotRoles(stage).map(({ id, key, role }) => {
    const held =
      role === "outgoing"
        ? stage.outgoing?.view
        : role === "parked"
          ? stage.parked?.view
          : undefined;
    const entry = role === "shown" ? card : role === "warm" ? warm : held?.entry;
    const at = role === "shown" ? view : role === "warm" ? candidateView : held?.view;
    if (!entry || !at) return null;
    const isShown = role === "shown";
    const style: CSSProperties = isShown
      ? {
          position: "relative",
          // Its surface fills the room a maximized card has (`cardFloor`).
          ...(maximized ? { "--card-floor": "var(--card-max-height)" } : {}),
          // Selected but not ready: the drawing it replaces stays
          // in sight while this card draws underneath.
          ...(stage.revealed ? {} : { opacity: 0, pointerEvents: "none" }),
          // A prepared card coming forward appears by that move alone.
          ...(forward.current?.key === key
            ? {}
            : { transition: "opacity var(--dur-fast) var(--ease-out)" }),
        }
      : role === "warm"
        ? {
            // Drawn at its own width where it will appear, unseen.
            position: "absolute",
            top: 0,
            left: "50%",
            width: at.width,
            transform: "translateX(-50%)",
            opacity: 0,
            pointerEvents: "none",
          }
        : role === "parked"
          ? {
              position: "absolute",
              top: 0,
              left: 0,
              width: at.width,
              visibility: "hidden",
              pointerEvents: "none",
            }
          : { ...(held ? leavingBox(held) : {}), pointerEvents: "none" };
    return (
      <StageEntry
        key={key}
        entryId={entry.id}
        role={role}
        ready={stage.revealed || (stage.outgoing !== null && !departed)}
        enabled={entrancesReady && stage.outgoing === null}
        initial={id === bootCardId}
        style={style}
      >
        {/* The decoration is part of this drawing, not the pager's
            envelope. A pending body and a departing card carry their
            peeks through exactly the same opacity and lifetime. */}
        <CardPeeks
          count={count}
          // A card opened from the list stands alone in front of
          // it, and the conversation is no entry of the stack.
          style={maximized || listView || entry.conversation ? { display: "none" } : undefined}
        />
        {/* Always provided, so a prepared entry promoted in place keeps its tree. */}
        <CardSizeContext.Provider
          value={isShown ? cardSize : role === "outgoing" ? (held?.corner?.size ?? null) : null}
        >
          <CardFindContext.Provider
            value={isShown ? cardFind : role === "outgoing" ? (held?.corner?.find ?? null) : null}
          >
            {/* Offered to every entry, so a prepared entry promoted in place
            offers full screen from birth; only a shown card opens it. */}
            <ExpandPartContext.Provider value={isShown ? openPart : noop}>
              <EntrySurface
                entry={entry}
                view={at}
                role={role}
                active={isShown}
                theme={theme}
                slot={key}
                drawKey={drawKey(entry, at)}
                onDrawn={markDrawn}
                onHeld={markHeld}
                onBorn={markBorn}
                onInteraction={isShown ? cancelGeometry : undefined}
                onClose={isShown ? closeRecord : noop}
                onAction={isShown ? onCardAction : noAction}
                onPicture={isShown ? openPictures : undefined}
                onThread={isShown ? showThread : undefined}
                working={working(entry)}
              />
            </ExpandPartContext.Provider>
          </CardFindContext.Provider>
        </CardSizeContext.Provider>
      </StageEntry>
    );
  });
}
