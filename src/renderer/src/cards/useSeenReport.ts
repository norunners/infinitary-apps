import type { Card } from "@shared/cards";
import { readsSeenUpdate } from "@shared/contractFeatures";
import type { FirstmateApi } from "@shared/windowApi";
import { useEffect, useState } from "react";
import { usePresence } from "../ambient/presence";
import { useShellStore } from "../app/store";

function windowPresent(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

/**
 * Whether `event` is a frame's bridge saying its own window gained or lost
 * the focus (frameScript.ts). The window coming back to the front while the
 * focus sits inside a card's body gives that frame the focus, and the
 * window's own page hears no focus of its own.
 */
function frameFocusNotice(event: MessageEvent): boolean {
  const data: unknown = event.data;
  return typeof data === "object" && data !== null && "type" in data && data.type === "focused";
}

/**
 * INF-7038's plan, Part 1: a touch this long before an update drew still
 * counts as someone being there to see it.
 */
export const TOUCHED_BEFORE_MS = 10_000;

/** How often a report that waits for a touch asks the system again. */
export const ASK_IDLE_EVERY_MS = 2_000;

/** How the page learns that this computer was touched. */
export type Touches = {
  now: () => number;
  /** Seconds since this computer's keyboard or mouse was last touched, as the system reads it. */
  idleSeconds: () => Promise<number>;
  /** When this window last heard a key or the pointer, which the page knows before the system's next reading. */
  lastWindowTouch: () => number;
  onWindowTouch: (listener: () => void) => () => void;
};

/**
 * Calls `report` once while someone is at this computer, for an update drawn
 * at `drawnAt` in a visible, focused window (docs/card-authoring.md, "Seen"):
 * never while an away reason holds, and only once the computer was touched
 * in the `TOUCHED_BEFORE_MS` before the drawing or any time after it. A
 * computer that cannot tell (`watched` false) reports at once. Returns a stop.
 */
export function reportWhileHere(
  presence: { away: boolean; watched: boolean },
  drawnAt: number,
  report: () => void,
  touches: Touches,
): () => void {
  if (!presence.watched) {
    report();
    return () => {};
  }
  if (presence.away) return () => {};
  const since = drawnAt - TOUCHED_BEFORE_MS;
  let done = false;
  let asking = false;
  let stopListening = () => {};
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    done = true;
    stopListening();
    clearInterval(timer);
  };
  const touchedSince = (at: number) => {
    if (done || at < since) return;
    stop();
    report();
  };
  const check = () => {
    if (done) return;
    touchedSince(touches.lastWindowTouch());
    if (done || asking) return;
    asking = true;
    touches.idleSeconds().then(
      (seconds) => {
        asking = false;
        touchedSince(touches.now() - seconds * 1000);
      },
      () => {
        asking = false;
      },
    );
  };
  stopListening = touches.onWindowTouch(check);
  timer = setInterval(check, ASK_IDLE_EVERY_MS);
  check();
  return stop;
}

let lastWindowTouch = Number.NEGATIVE_INFINITY;
const windowTouchListeners = new Set<() => void>();
let followingTouches = false;

/** This window's own keys and pointer, and the system's reading for every other touch. */
const windowTouches: Touches = {
  now: () => Date.now(),
  idleSeconds: async () => (await window.infinitary.app.idle()).seconds,
  lastWindowTouch: () => lastWindowTouch,
  onWindowTouch: (listener) => {
    if (!followingTouches) {
      followingTouches = true;
      const touched = () => {
        lastWindowTouch = Date.now();
        for (const heard of [...windowTouchListeners]) heard();
      };
      for (const type of ["keydown", "pointerdown", "pointermove", "wheel"])
        window.addEventListener(type, touched, { capture: true, passive: true });
    }
    windowTouchListeners.add(listener);
    return () => windowTouchListeners.delete(listener);
  },
};

/** Choose only a request the home advertised; legacy reports keep their two arguments. */
export async function reportDrawnUpdate(
  card: Pick<Card, "id" | "offerId" | "lifecycleId" | "currentUpdateId">,
  readsUpdate: boolean,
  reporter: Pick<FirstmateApi["cards"], "seen" | "seenUpdate">,
): Promise<void> {
  if (readsUpdate) {
    if (card.lifecycleId && card.currentUpdateId)
      await reporter.seenUpdate(card.id, card.lifecycleId, card.currentUpdateId);
  } else if (card.offerId) {
    await reporter.seen(card.id, card.offerId);
  }
}

/**
 * How long a sighting the owner did not take waits before it goes again: each
 * wait in turn, then the last one for as long as the update stays drawn in
 * front (INF-13019: a failed sighting left the shown card new for good).
 */
export const SEEN_RETRY_MS = [2_000, 5_000, 15_000, 30_000] as const;

/**
 * Runs `attempt` until it resolves, waiting `SEEN_RETRY_MS` after each
 * rejection, until the returned stop runs.
 */
export function sendUntilTaken(attempt: () => Promise<void>): () => void {
  let stopped = false;
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const send = () => {
    if (stopped) return;
    attempt().catch(() => {
      if (stopped) return;
      const wait = SEEN_RETRY_MS[Math.min(tries, SEEN_RETRY_MS.length - 1)];
      tries += 1;
      timer = setTimeout(send, wait);
    });
  };
  send();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

type Sighted = { id: string; offerId: string; lifecycleId?: string; currentUpdateId?: string };

/**
 * Sends one sighting of `card`, unless `still` turns false while the request
 * the owner reads is chosen; a refused one rejects.
 */
async function sendSighting(
  card: Sighted,
  viewReads: boolean | null,
  still: () => boolean,
): Promise<void> {
  // The healthcheck reaches the owner, not this window's build. Older homes omit changes.
  const reads: boolean =
    viewReads === null
      ? await window.infinitary.app
          .healthcheck()
          .then((home) => readsSeenUpdate(home.protocolVersion, home.changes))
      : viewReads;
  if (!still()) return;
  const { id, lifecycleId, currentUpdateId } = card;
  // INF-4541: the sighting reads at once (the intent table's `seen`), so "N new" walks on
  // before the owner's mark comes back; one the owner did not take leaves the card new.
  const intent =
    reads && lifecycleId && currentUpdateId
      ? useShellStore.getState().seeUpdate({ id, lifecycleId, currentUpdateId })
      : undefined;
  try {
    await reportDrawnUpdate(card, reads, window.infinitary.cards);
  } catch (error) {
    if (intent) useShellStore.getState().unseeUpdate(intent);
    throw error;
  }
}

/**
 * Report only the exact released update that actually drew in a foreground
 * view while someone is there, again while the owner does not take it.
 * Returns a press that sends the card's sighting at once, the press itself
 * being someone there, or undefined with no card to report or a view that
 * reads only.
 */
export function useSeenReport(card: Card | undefined, drawn: boolean): (() => void) | undefined {
  const [present, setPresent] = useState(windowPresent);
  const presenceRead = usePresence((s) => s.read);
  const away = usePresence((s) => s.away);
  const watched = usePresence((s) => s.watched);
  const loaded = useShellStore((s) => s.cardsSnapshotLoaded);
  const mac = useShellStore((s) => s.thisMac);
  // A view too far apart from its home reads only, and the home refuses every
  // sighting there (`changesOff`), so it neither sends nor offers the press.
  const canReport = mac?.role !== "view" || mac.readOnly === null;
  const reachable = canReport && (mac?.role !== "view" || mac.contact === "in-reach");
  // A view knows from its home's welcome (docs/view.md, "What the cards there read"), so a
  // sighting there is one request; the first mate's own computer asks its own first mate.
  const viewReads = mac?.role === "view" ? mac.seenUpdates === true : null;
  useEffect(() => {
    const update = () => setPresent(windowPresent());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      clearTimeout(timer);
      timer = setTimeout(update, 0);
    };
    const notice = (event: MessageEvent) => {
      if (frameFocusNotice(event)) settle();
    };
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    window.addEventListener("blur", settle);
    window.addEventListener("message", notice);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", settle);
      window.removeEventListener("message", notice);
    };
  }, []);
  const id = card?.id;
  const offerId = card?.offerId;
  const lifecycleId = card?.lifecycleId;
  const updateId = card?.currentUpdateId;
  useEffect(() => {
    if (!present || !drawn || !loaded || !reachable || !presenceRead || !id || !offerId) return;
    let cancelled = false;
    let stopSending = () => {};
    const sighted: Sighted = { id, offerId, lifecycleId, currentUpdateId: updateId };
    // Sent again while this same update stays drawn in front with someone
    // there: any change to those runs this effect again, which stops it.
    const report = () => {
      stopSending = sendUntilTaken(() =>
        sendSighting(sighted, viewReads, () => !cancelled && windowPresent()),
      );
    };
    // Each change to presence or the window's front draws the update anew, from now.
    const stop = reportWhileHere({ away, watched }, Date.now(), report, windowTouches);
    return () => {
      cancelled = true;
      stop();
      stopSending();
    };
  }, [
    present,
    drawn,
    loaded,
    reachable,
    presenceRead,
    viewReads,
    away,
    watched,
    id,
    offerId,
    lifecycleId,
    updateId,
  ]);
  if (!id || !offerId || !canReport) return undefined;
  return () =>
    void sendSighting(
      { id, offerId, lifecycleId, currentUpdateId: updateId },
      viewReads,
      () => true,
    ).catch(() => {});
}
