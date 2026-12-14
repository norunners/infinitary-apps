import { useRef } from "react";
import type { StageMove } from "../../cards/stageMoves";
import { motionEase, motionToken } from "../../design/motion";
import { CENTER_VIEWS, type CenterView, CONVERSATION_ENTRY_ID } from "../stack";
import type { ViewMove } from "../stackActions";

/**
 * One change of the view on the stage (docs/renderer.md, "The center
 * views"): from which view to which, and the motion the action that made it
 * stamped (`ViewMove`), or null when no action stamped it, such as a card
 * leaving. `id` tells one change from the next.
 */
export type ViewTurn = {
  id: number;
  from: CenterView;
  to: CenterView;
  motion: ViewMove["motion"] | null;
};

/**
 * The last change of the view on the stage, `center` being the view now
 * (null with nothing up). A stamp counts only for the change made in the
 * same render as it, so a stale one never moves a later change.
 */
export function useViewTurn(center: CenterView | null, viewMove: ViewMove): ViewTurn | null {
  const last = useRef({ center, played: viewMove.seq, turn: null as ViewTurn | null });
  const now = last.current;
  if (center !== now.center) {
    const stamped = viewMove.seq !== now.played && viewMove.to === center;
    now.turn =
      now.center && center
        ? {
            id: (now.turn?.id ?? 0) + 1,
            from: now.center,
            to: center,
            motion: stamped ? viewMove.motion : null,
          }
        : null;
    now.center = center;
  }
  now.played = viewMove.seq;
  return now.turn;
}

/** Which way a slide from `from` to `to` goes: the row's order, as an arrow's page does. */
export function slideDir(from: CenterView, to: CenterView): 1 | -1 {
  return CENTER_VIEWS.indexOf(to) > CENTER_VIEWS.indexOf(from) ? 1 : -1;
}

/** Whether the change slides the list in or out, which moves as a whole beside the stage. */
export function listSlides(turn: ViewTurn | null): boolean {
  return turn?.motion === "slide" && (turn.from === "list" || turn.to === "list");
}

/**
 * The stage's move for a drawing replaced by a change of view: a slide by
 * the row for the switch, its keys, the strip and Esc out of the
 * conversation, Depth for an entry a tile opened and its return, and a cut
 * for a drawing that stood unseen behind the resting list. Undefined leaves
 * the stack's own rule (`pagerStageMove`).
 */
export function viewStageMove(
  turn: ViewTurn | null,
  outgoing: { id: string },
  incoming: { id: string } | undefined,
): StageMove | undefined {
  if (!turn?.motion) return undefined;
  if (outgoing.id !== CONVERSATION_ENTRY_ID && incoming?.id !== CONVERSATION_ENTRY_ID)
    return undefined;
  if (turn.motion === "depth") return { kind: "depth" };
  if (turn.from === "list" || turn.to === "list") return { kind: "cut" };
  return { kind: "page", dir: slideDir(turn.from, turn.to) };
}

/**
 * Slides the list and the stage past each other for a change to or from
 * the resting list (`listSlides`): the one leaving goes out the far side
 * as the one coming slides in from the near side, over `--dur-page`. The
 * stage coming in waits, unseen, until its entry is ready (`reveal`).
 * Returns what stops it, and what plays the waiting half.
 */
export function slideList(
  turn: ViewTurn,
  list: HTMLElement | null,
  stage: HTMLElement | null,
): { stop: () => void; reveal: () => void } {
  const running: Animation[] = [];
  let waiting: Animation | null = null;
  const stop = () => {
    for (const animation of running) animation.cancel();
  };
  const probe = list ?? stage;
  const duration = probe ? motionToken(probe, "--dur-page") : 0;
  if (!probe || duration <= 0) return { stop, reveal: () => {} };
  const easing = motionEase(probe);
  const dir = slideDir(turn.from, turn.to);
  const shift = motionToken(probe, "--move-page") * dir;
  // Each keeps its own scale through the slide: its resting place behind
  // the other (`depth`) is drawn only once the slide is over.
  const out = (element: HTMLElement) =>
    element.animate(
      [
        { opacity: 1, scale: "1", transform: "translateX(0)" },
        { opacity: 0, scale: "1", transform: `translateX(${-shift}px)` },
      ],
      { duration, easing },
    );
  const come = (element: HTMLElement) =>
    element.animate(
      [
        { opacity: 0, scale: "1", transform: `translateX(${shift}px)` },
        { opacity: 1, scale: "1", transform: "translateX(0)" },
      ],
      { duration, easing, fill: "backwards" },
    );
  const toList = turn.to === "list";
  const leaving = toList ? stage : list;
  const coming = toList ? list : stage;
  if (leaving) running.push(out(leaving));
  if (coming) {
    const animation = come(coming);
    running.push(animation);
    // A stage whose entry still draws holds at the first frame, unseen.
    if (!toList) {
      animation.pause();
      waiting = animation;
    }
  }
  return {
    stop,
    reveal: () => {
      waiting?.play();
      waiting = null;
    },
  };
}
