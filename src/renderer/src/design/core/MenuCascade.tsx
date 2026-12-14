import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePopoverPresence } from "../motion";
import {
  EDGE,
  MENU_ITEMS,
  type MenuAction,
  MenuPanel,
  type RowMenuItem,
  stepMenuFocus,
} from "./MenuPanel";

/** An item of a cascading menu's first panel: one that opens a submenu carries it. */
export type CascadeItem =
  | (Omit<MenuAction, "submenu" | "expanded"> & {
      submenu?: { label: string; items: RowMenuItem[] };
    })
  | { separator: true };

/** Space between the trigger and the first panel, and between the two panels. */
const GAP = 4;

/** How long the pointer rests on another item before an open submenu swaps to it. */
const REST_MS = 250;

/**
 * A row menu whose items open submenus (design skill RowMenu, "A
 * submenu"): the first panel under its trigger, flipped above it when it
 * would run past the window's bottom edge, and each submenu beside the item
 * that opens it, toward the end of the line, or toward its start where the
 * window has no room there. The pointer opens a submenu by resting on its
 * item; the keyboard walks a panel with the up and down arrows, opens a
 * submenu with the arrow toward the end of the line, Enter or Space, goes
 * back with the other arrow, and Escape closes the whole menu. A pick runs
 * its item and closes it; the opener (`onClose`) returns focus to the
 * trigger. It portals to `document.body`, as `RowMenu`'s panel does.
 */
export function MenuCascade({
  open,
  label,
  items,
  trigger,
  onClose,
}: {
  open: boolean;
  label: string;
  items: readonly CascadeItem[];
  trigger: RefObject<HTMLElement | null>;
  /** Escape, an outside press or a pick closed it; give focus back to the trigger. */
  onClose: () => void;
}) {
  const first = useRef<HTMLDivElement | null>(null);
  const second = useRef<HTMLDivElement | null>(null);
  const drawn = usePopoverPresence(open, first, trigger);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [beside, setBeside] = useState<{ top: number; left: number } | null>(null);
  /** Focus moves into the submenu once it is drawn: it opened by a key, not the pointer. */
  const focusInto = useRef(false);
  const rest = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(rest.current), []);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const close = useCallback(() => {
    clearTimeout(rest.current);
    setOpened(null);
    onCloseRef.current();
  }, []);

  useEffect(() => {
    if (!open) {
      setOpened(null);
      setPlace(null);
    }
  }, [open]);

  const placeFirst = useCallback(() => {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    const height = first.current?.offsetHeight ?? 0;
    const width = first.current?.offsetWidth ?? 0;
    const below = rect.bottom + GAP;
    const top =
      below + height <= window.innerHeight - EDGE ? below : Math.max(EDGE, rect.top - GAP - height);
    const rtl = document.documentElement.dir === "rtl";
    const start = rtl ? rect.right - width : rect.left;
    const left = Math.max(EDGE, Math.min(start, window.innerWidth - width - EDGE));
    setPlace((prev) => (prev?.top === top && prev.left === left ? prev : { top, left }));
  }, [trigger]);

  const placeSecond = useCallback(() => {
    const panel = first.current;
    const row = opened
      ? panel?.querySelector<HTMLElement>(`[data-menu-item="${CSS.escape(opened)}"]`)
      : null;
    if (!panel || !row || !place) return;
    // Layout boxes, never getBoundingClientRect: while the first panel still
    // grows in (a scale transform), its drawn box is smaller than where it settles.
    const panelLeft = place.left;
    const panelRight = place.left + panel.offsetWidth;
    const rowTop = place.top + row.offsetTop - panel.scrollTop;
    const width = second.current?.offsetWidth ?? 0;
    const height = second.current?.offsetHeight ?? 0;
    const rtl = document.documentElement.dir === "rtl";
    const after = rtl ? panelLeft - GAP - width : panelRight + GAP;
    const before = rtl ? panelRight + GAP : panelLeft - GAP - width;
    const fits = (x: number) => x >= EDGE && x + width <= window.innerWidth - EDGE;
    // A narrow window or record has no room toward the end of the line, so the submenu flips.
    const left = fits(after)
      ? after
      : fits(before)
        ? before
        : Math.max(EDGE, window.innerWidth - width - EDGE);
    // Its first item sits level with the item that opened it, shifted up to stay in the window.
    const top = Math.max(EDGE, Math.min(rowTop - 6, window.innerHeight - height - EDGE));
    setBeside((prev) => (prev?.top === top && prev.left === left ? prev : { top, left }));
  }, [opened, place]);

  const focusFirst = useCallback(() => {
    const node = first.current;
    if (!node) return;
    (
      node.querySelector<HTMLElement>('[aria-current="true"]') ??
      node.querySelector<HTMLElement>(MENU_ITEMS)
    )?.focus();
  }, []);

  const mountFirst = useCallback(
    (node: HTMLDivElement | null) => {
      first.current = node;
      if (!node) return;
      placeFirst();
      focusFirst();
    },
    [placeFirst, focusFirst],
  );

  // The items can arrive after the panel opens (a menu that reads its lists
  // on opening): the item that held focus is gone, so focus moves to the new
  // ones rather than falling to the page.
  useLayoutEffect(() => {
    if (!open || !first.current || items.length === 0) return;
    const active = document.activeElement;
    if (first.current.contains(active) || second.current?.contains(active)) return;
    focusFirst();
  }, [open, items, focusFirst]);

  const mountSecond = useCallback(
    (node: HTMLDivElement | null) => {
      second.current = node;
      if (!node) return;
      placeSecond();
      if (!focusInto.current) return;
      focusInto.current = false;
      node.querySelector<HTMLElement>(MENU_ITEMS)?.focus();
    },
    [placeSecond],
  );

  useLayoutEffect(() => {
    if (opened) placeSecond();
    else setBeside(null);
  }, [opened, placeSecond]);

  const openItem = useCallback(
    (id: string, byKey: boolean) => {
      focusInto.current = byKey;
      if (opened === id && byKey) {
        second.current?.querySelector<HTMLElement>(MENU_ITEMS)?.focus();
        focusInto.current = false;
        return;
      }
      setOpened(id);
    },
    [opened],
  );

  useEffect(() => {
    if (!open) return;
    const inside = (target: Node) =>
      trigger.current?.contains(target) ||
      first.current?.contains(target) ||
      second.current?.contains(target);
    const onDown = (event: PointerEvent) => {
      if (!inside(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      clearTimeout(rest.current);
      if (event.key === "Escape") {
        // The menu owns this Escape: the record and the shell must not also close.
        event.stopPropagation();
        event.preventDefault();
        close();
        return;
      }
      const rtl = document.documentElement.dir === "rtl";
      const forward = rtl ? "ArrowLeft" : "ArrowRight";
      const back = rtl ? "ArrowRight" : "ArrowLeft";
      const active = document.activeElement;
      if (second.current?.contains(active)) {
        if (event.key === back && opened) {
          event.preventDefault();
          const id = opened;
          setOpened(null);
          first.current
            ?.querySelector<HTMLElement>(`[data-menu-item="${CSS.escape(id)}"]`)
            ?.focus();
          return;
        }
        stepMenuFocus(second.current, event);
        return;
      }
      if (first.current?.contains(active)) {
        const id = (active as HTMLElement | null)?.dataset.menuItem;
        const item = items.find((each) => !("separator" in each) && each.id === id);
        if (event.key === forward && item && !("separator" in item) && item.submenu) {
          event.preventDefault();
          openItem(item.id, true);
          return;
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") setOpened(null);
        stepMenuFocus(first.current, event);
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", placeFirst);
    window.addEventListener("scroll", placeFirst, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", placeFirst);
      window.removeEventListener("scroll", placeFirst, true);
    };
  }, [open, opened, items, trigger, close, openItem, placeFirst]);

  useLayoutEffect(() => {
    if (open) placeFirst();
  });

  const submenu = (() => {
    const item = items.find((each) => !("separator" in each) && each.id === opened);
    return item && !("separator" in item) ? item.submenu : undefined;
  })();

  if (!drawn) return null;
  return createPortal(
    <>
      <MenuPanel
        ref={mountFirst}
        label={label}
        items={items.map((item): RowMenuItem => {
          if ("separator" in item) return item;
          const { submenu, ...action } = item;
          return submenu ? { ...action, submenu: true, expanded: item.id === opened } : action;
        })}
        style={place ? { top: place.top, left: place.left } : { top: -9999, left: -9999 }}
        onPick={(item) => {
          if (item.submenu) {
            openItem(item.id, true);
            return;
          }
          close();
          item.onSelect?.();
        }}
        onPoint={(item) => {
          clearTimeout(rest.current);
          const next = item.submenu ? item.id : null;
          if (next === opened) return;
          // With a submenu open, the pointer must rest on another item before
          // it swaps: a diagonal move toward the open submenu crosses items on the way.
          if (opened === null) {
            if (next) openItem(next, false);
          } else
            rest.current = window.setTimeout(
              () => (next ? openItem(next, false) : setOpened(null)),
              REST_MS,
            );
        }}
      />
      {open && submenu && (
        <MenuPanel
          key={opened}
          ref={mountSecond}
          label={submenu.label}
          items={submenu.items}
          style={beside ? { top: beside.top, left: beside.left } : { top: -9999, left: -9999 }}
          onPick={(item) => {
            close();
            item.onSelect?.();
          }}
          onPoint={() => clearTimeout(rest.current)}
        />
      )}
    </>,
    document.body,
  );
}
