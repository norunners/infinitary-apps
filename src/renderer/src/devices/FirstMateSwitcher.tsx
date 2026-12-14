import type { TakeOverOffer } from "@shared/devices";
import {
  type FirstMateRow,
  type FirstMatesView,
  type ShowFirstMateRefusal,
  switches,
} from "@shared/firstMates";
import * as m from "@shared/i18n/messages.generated";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useCommandKeys } from "../app/keyHints";
import { useShellStore } from "../app/store";
import { StatusDot, type StatusDotTone } from "../design";
import {
  EDGE,
  MENU_ITEMS,
  MenuPanel,
  type RowMenuItem,
  stepMenuFocus,
} from "../design/core/MenuPanel";
import { usePopoverPresence } from "../design/motion";
import { RemoteControlLineView, useCatchUp } from "./RemoteControl";
import { isView } from "./viewWords";
import "./remoteControl.css";

/**
 * The top line while this computer keeps more than one first mate (design
 * skill `components/devices/RemoteControl`, "Several first mates";
 * docs/view.md): it names the one the window shows and is their switcher. A
 * press or its key opens a menu in place with each first mate, how it
 * answers from here and the shown one marked, then Add another first mate
 * and Manage first mates. With one kept it is today's line.
 */

/** Space between the line and its menu. */
const GAP = 4;

/** What a row's line under its name says: where it is, or how it answers from here. */
export function reachWords(row: FirstMateRow): string {
  if (row.reach === "shown") return m.devicesFirstMatesShownNow();
  if (row.own) return m.devicesFirstMatesThisComputer();
  if (row.reach === "answers") return m.devicesFirstMatesAnswers();
  if (row.reach === "not-answering") return m.devicesFirstMatesNotAnswering();
  if (row.reach === "cannot-control") return m.devicesFirstMatesCannotControl();
  return m.devicesFirstMatesChecking();
}

/**
 * The dot beside a first mate: answering or shown, not answering from here,
 * still checking, or idle where it does not let this computer control it.
 */
export function reachTone(row: FirstMateRow): StatusDotTone {
  if (row.reach === "not-answering") return "warn";
  if (row.reach === "cannot-control") return "idle";
  if (row.reach === "checking") return "ring";
  return "ok";
}

/** Why the window did not switch to a first mate. */
export function refusedWords(refused: ShowFirstMateRefusal): string {
  if (refused === "remote-access-disabled") return m.settingsPolicyRemoteOff();
  return refused === "busy"
    ? m.devicesFirstMatesRefusedBusy()
    : m.devicesFirstMatesRefusedNotKept();
}

/**
 * Switches the window to a kept first mate, from the switcher, Settings ->
 * Devices or command search. A refusal is kept for that first mate's item
 * and row to say; `menu` opens the switcher's menu to say it where the pick
 * left nothing on screen.
 */
export async function showFirstMate(id: string, { menu }: { menu: boolean }): Promise<void> {
  useShellStore.setState({ firstMateRefused: null });
  const answer = await window.infinitary.devices
    .showFirstMate(id)
    .catch(() => ({ shown: false, refused: "busy" as const }));
  if (answer.shown) return;
  useShellStore.setState({
    firstMateRefused: { id, refused: answer.refused ?? "busy" },
    ...(menu ? { firstMatesOpen: true } : {}),
  });
}

/** Why a row offers Take over: its computer slept, quit or is out of reach. */
export function takeOverWhy(name: string, offer: TakeOverOffer): string {
  if (offer.goodbye === "sleep") return m.settingsTakeOverSlept({ name });
  if (offer.goodbye === "quit") return m.settingsTakeOverQuit({ name });
  return m.settingsTakeOverLost({ name });
}

/**
 * The menu's items: each first mate with its reach, the shown one checked,
 * then the two ways on. A first mate that cannot be switched to but offers
 * Take over has a Take over item under it, which opens its row's question
 * in Settings -> Devices without switching (docs/view.md, "A computer that
 * cannot control").
 */
export function switcherItems(
  view: FirstMatesView,
  refused: { id: string; refused: ShowFirstMateRefusal } | null,
  actions: {
    show: (id: string) => void;
    takeOver: (id: string) => void;
    add: () => void;
    manage: () => void;
  },
): RowMenuItem[] {
  return [
    ...view.rows.flatMap((row): RowMenuItem[] => [
      {
        id: `first-mate-${row.id}`,
        label: row.name,
        detail: refused?.id === row.id ? refusedWords(refused.refused) : reachWords(row),
        leading: <StatusDot tone={reachTone(row)} label={reachWords(row)} nativeTitle={false} />,
        chosen: row.id === view.shown,
        disabled: row.reach === "cannot-control",
        onSelect: () => actions.show(row.id),
      },
      ...(row.takeOver
        ? [
            {
              id: `first-mate-take-over-${row.id}`,
              label: m.settingsFirstMatesTakeOverNamed({ name: row.name }),
              // It cannot take over until that computer said what taking over needs.
              detail: row.takeOver.ready
                ? takeOverWhy(row.name, row.takeOver)
                : m.settingsTakeOverNeverTold({ name: row.name }),
              disabled: !row.takeOver.ready,
              onSelect: () => actions.takeOver(row.id),
            },
          ]
        : []),
    ]),
    { separator: true },
    { id: "first-mate-add", label: m.devicesFirstMatesAdd(), onSelect: actions.add },
    { id: "first-mate-manage", label: m.devicesFirstMatesManage(), onSelect: actions.manage },
  ];
}

/**
 * Settings -> Devices, at its first mates, or at Add another first mate's
 * ways; `takeOver` opens that first mate's row with its Take over question asked.
 */
export function openFirstMatesSettings(at: "list" | "add", takeOver?: string): void {
  useShellStore.setState({
    view: "settings",
    settingsSection: "devices",
    firstMatesOpen: false,
    firstMateTakeOver: takeOver ?? null,
  });
  const place = at === "add" ? "[data-first-mates-add] button" : "[data-first-mates]";
  // Drawn a frame or two after the section opens.
  let tries = 0;
  const find = () => {
    const found = document.querySelector<HTMLElement>(place);
    if (found) {
      found.scrollIntoView({ block: "nearest" });
      if (at === "add") found.focus();
      return;
    }
    if (++tries < 60) requestAnimationFrame(find);
  };
  requestAnimationFrame(find);
}

/** The top bar's left line: the switcher while more than one first mate is kept, else today's line. */
export function FirstMateLine() {
  const view = useShellStore((s) => s.firstMates);
  const thisMac = useShellStore((s) => s.thisMac);
  const catchUp = useCatchUp(isView(thisMac) ? thisMac : null);
  if (!switches(view) || !view) {
    if (!isView(thisMac)) return null;
    return <RemoteControlLineView mac={thisMac} catchUp={catchUp} />;
  }
  const shown = view.rows.find((row) => row.id === view.shown);
  return (
    <FirstMateSwitcher view={view}>
      {isView(thisMac) && !shown?.own ? (
        <RemoteControlLineView mac={thisMac} catchUp={catchUp} inControl />
      ) : (
        <OwnLine name={shown?.name ?? ""} />
      )}
    </FirstMateSwitcher>
  );
}

/** This computer's own first mate, shown: its name, its dot saying "Your first mate on Mac mini". */
function OwnLine({ name }: { name: string }) {
  return (
    <div className="fm-remote-line" data-first-mate-own="">
      <StatusDot tone="ok" label={m.devicesFirstMatesLineOwnNamed({ name })} />
      <span className="fm-remote-name">{name}</span>
    </div>
  );
}

function FirstMateSwitcher({
  view,
  children,
}: {
  view: FirstMatesView;
  children: React.ReactNode;
}) {
  const open = useShellStore((s) => s.firstMatesOpen);
  const refused = useShellStore((s) => s.firstMateRefused);
  const setOpen = useCallback(
    (value: boolean) =>
      useShellStore.setState(
        value ? { firstMatesOpen: true } : { firstMatesOpen: false, firstMateRefused: null },
      ),
    [],
  );
  const keys = useCommandKeys("first-mates.open");
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const drawn = usePopoverPresence(open, menu, trigger);
  const place = useCallback(() => {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    const width = menu.current?.offsetWidth ?? 0;
    const left = Math.max(EDGE, Math.min(rect.left, window.innerWidth - width - EDGE));
    const top = rect.bottom + GAP;
    setAnchor((prev) => (prev?.top === top && prev.left === left ? prev : { top, left }));
  }, []);
  // Focus lands on the shown first mate as the menu mounts.
  const mountMenu = useCallback(
    (node: HTMLDivElement | null) => {
      menu.current = node;
      if (!node) return;
      place();
      (
        node.querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]') ??
        node.querySelector<HTMLButtonElement>(MENU_ITEMS)
      )?.focus();
    },
    [place],
  );
  // Opening reads the list fresh, each one's reach from its live link.
  useEffect(() => {
    if (!open) return;
    void window.infinitary.devices
      .firstMates()
      .then((firstMates) => useShellStore.setState({ firstMates }))
      .catch(() => {});
  }, [open]);
  useEffect(() => {
    if (!open) return;
    place();
    const inside = (target: Node) =>
      trigger.current?.contains(target) || menu.current?.contains(target);
    const onDown = (event: PointerEvent) => {
      if (!inside(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // The menu owns this Escape; the shell's own must not also hear it.
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
        return;
      }
      stepMenuFocus(menu.current, event);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", place);
    };
  }, [open, place, setOpen]);
  const items = switcherItems(view, refused, {
    show: (id) => {
      setOpen(false);
      if (id === view.shown) {
        trigger.current?.focus();
        return;
      }
      void showFirstMate(id, { menu: true });
    },
    takeOver: (id) => openFirstMatesSettings("list", id),
    add: () => openFirstMatesSettings("add"),
    manage: () => openFirstMatesSettings("list"),
  });
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="fm-first-mate-switcher"
        data-first-mate-switcher=""
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={m.devicesFirstMatesSwitchNamed({
          name: view.rows.find((row) => row.id === view.shown)?.name ?? "",
        })}
        aria-keyshortcuts={keys["aria-keyshortcuts"]}
        title={
          keys.keys ? `${m.devicesFirstMatesSwitch()} ${keys.keys}` : m.devicesFirstMatesSwitch()
        }
        onClick={() => setOpen(!open)}
      >
        {children}
        <svg
          className="fm-first-mate-chevron"
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {drawn &&
        createPortal(
          <div data-first-mate-menu="">
            <MenuPanel
              ref={mountMenu}
              label={m.devicesFirstMatesMenu()}
              items={items}
              style={{
                top: anchor?.top ?? 0,
                left: anchor?.left ?? 0,
                visibility: anchor ? "visible" : "hidden",
                minWidth: 240,
              }}
              onPick={(item) => item.onSelect?.()}
            />
          </div>,
          document.body,
        )}
    </>
  );
}
