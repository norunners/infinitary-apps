import * as m from "@shared/i18n/messages.generated";
import type React from "react";
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { usePresence } from "../ambient/presence";
import { cardTaskOf } from "../cards/cardTask";
import { taskKeyIndex } from "../cards/taskLinks";
import { crewOrbit } from "../character/crew/crewSignal";
import { Input, KeyCap } from "../design";
import { thisDesktop } from "../design/core/desktop";
import { useInstalledKeymap } from "../design/core/installedKeys";
import { usePopoverPresence } from "../design/motion";
import { showFirstMate } from "../devices/FirstMateSwitcher";
import { sectionWaitsForUpdate, showsSection } from "../devices/viewWords";
import { pluginHost } from "../plugins/host";
import { beginPointing, settingsPlaceState } from "../plugins/point/settingsPlace";
import {
  type CardSearchRow,
  cardSearchRefusal,
  cardSearchRows,
  searchableCard,
} from "./cardSearchRows";
import { cardStageUnreadSnapshot, subscribeCardStage } from "./cardStage";
import { type CommandRow, commandRows, selectedSearchIndex, stepSelection } from "./commandRows";
import { type FirstMateSearchRow, firstMateSearchRows } from "./firstMateSearchRows";
import { useProjectFocus } from "./projectFocus";
import { type SettingSearchRow, settingSearchRows } from "./settingSearchRows";
import { closeCommandSearch, runWindowCommand, windowCommandRefusal } from "./shellCommands";
import { useShellStore } from "./store";

export function CommandSearch() {
  const open = useShellStore((s) => s.commandSearchOpen);
  const panel = useRef<HTMLDivElement>(null);
  const drawn = usePopoverPresence(open, panel, NO_TRIGGER);
  if (!drawn) return null;
  return (
    <div
      data-command-search-backdrop=""
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) closeCommandSearch();
      }}
      style={
        {
          position: "fixed",
          inset: 0,
          zIndex: 40,
          background: "color-mix(in srgb, var(--bg-0) 80%, transparent)",
          backdropFilter: "var(--blur-overlay)",
          WebkitBackdropFilter: "var(--blur-overlay)",
          WebkitAppRegion: "no-drag",
          pointerEvents: open ? "auto" : "none",
        } as React.CSSProperties
      }
    >
      <SearchPanel panel={panel} open={open} />
    </div>
  );
}

const NO_TRIGGER = { current: null };

type SearchRow = CommandRow | FirstMateSearchRow | CardSearchRow | SettingSearchRow;

function rowIdentity(row: SearchRow): string {
  if ("cardId" in row) return `card:${row.cardId}`;
  if ("setting" in row) return `setting:${row.setting.section}:${row.setting.item}`;
  if ("firstMateId" in row) return `first-mate:${row.firstMateId}`;
  return `command:${row.id}`;
}

function SearchPanel({
  panel,
  open,
}: {
  panel: React.RefObject<HTMLDivElement | null>;
  open: boolean;
}) {
  // Words typed into Settings' own field open it with them (`openCommandSearch`),
  // also when this panel first mounts for that opening.
  const startWords = useShellStore((s) => s.commandSearchWords);
  const [query, setQuery] = useState(startWords);
  const [selected, setSelected] = useState<string | null>(null);
  // The window as it would stand once search closes: every row is read
  // again whenever the shell changes, so a reason never goes stale.
  const shell = useShellStore();
  // Reveal can change New's availability without changing the shell selection.
  useSyncExternalStore(subscribeCardStage, cardStageUnreadSnapshot);
  const { bindings, panels, saved } = useInstalledKeymap();
  const presenceWatched = usePresence((s) => s.watched);
  const only = shell.commandSearchOnly;
  const opening = open ? (only ?? "mixed") : null;
  const [previousOpening, setPreviousOpening] = useState(opening);
  if (opening !== previousOpening) {
    setPreviousOpening(opening);
    if (opening !== null) {
      setQuery(startWords);
      setSelected(null);
    }
  }
  // Words typed into Settings' own field after it opened the search, before this field took focus.
  const [previousWords, setPreviousWords] = useState(startWords);
  if (startWords !== previousWords) {
    setPreviousWords(startWords);
    if (opening !== null) setQuery(startWords);
  }
  const typed = query.trim() !== "";
  const includeCards = only === "cards" || (only === null && typed);
  const includeSettings = only === "settings" || (only === null && typed);
  const { projectNames, shown: projectsShown } = useProjectFocus();
  useEffect(() => (open && includeCards ? taskKeyIndex.hold() : undefined), [open, includeCards]);
  useSyncExternalStore(taskKeyIndex.subscribe, taskKeyIndex.version, taskKeyIndex.version);

  const commands = only
    ? []
    : commandRows(
        query,
        (id) => windowCommandRefusal(id, { ...shell, commandSearchOpen: false }),
        bindings,
        {
          devices: shell.devicesShown,
          secrets: shell.secretsShown,
          browserDisabled: shell.browserDisabled,
        },
        panels,
        thisDesktop().keys,
        // The crew's pages are project groups while the crew animation is grouped by project.
        crewOrbit().byProject
          ? {
              "computers.previous": m.crewPreviousProjects(),
              "computers.next": m.crewNextProjects(),
            }
          : {},
      );
  const cards = includeCards
    ? cardSearchRows(shell, query, (card) => {
        const task = cardTaskOf(card);
        return task ? { project: projectNames.get(task.projectId), key: task.key } : {};
      })
    : [];
  // Each kept first mate by its computer's name, after the window's commands.
  const firstMates = only ? [] : firstMateSearchRows(shell.firstMates, query);
  const settings = includeSettings
    ? settingSearchRows(query, {
        thisMac: shell.thisMac,
        dock: thisDesktop().dock,
        material: thisDesktop().material,
        tmux: saved.preset === "tmux",
        projects: projectsShown || shell.crewGrouping === "project",
        presence: presenceWatched,
        sectionLabel: (id) => {
          const section = pluginHost.settingsSections.get(id);
          // A section behind a gate (Secrets, Devices) is known only once read; none holds a listed row.
          return section &&
            !section.enabled &&
            showsSection(shell.thisMac, section) &&
            !sectionWaitsForUpdate(shell.thisMac, section)
            ? section.label
            : undefined;
        },
      })
    : [];
  const rows: SearchRow[] = [...commands, ...firstMates, ...cards, ...settings];
  const label =
    only === "cards"
      ? m.shellCardSearchLabel()
      : only === "settings"
        ? m.shellSettingSearchLabel()
        : m.shellCommandSearchLabel();
  const first = rows[0] ? rowIdentity(rows[0]) : null;
  const at = selectedSearchIndex(rows.map(rowIdentity), selected);
  const chosen = at >= 0 ? rows[at] : undefined;
  const listId = useId();
  const optionId = (index: number) => `${listId}-${index}`;
  const field = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (opening === null) return;
    const input = field.current?.querySelector("input");
    input?.focus({ preventScroll: true });
    // Words it opened with keep typing on after the last of them.
    input?.setSelectionRange(input.value.length, input.value.length);
  }, [opening]);

  // Pin the first result once it is drawn so later board updates cannot retarget Enter.
  useLayoutEffect(() => {
    if (opening !== null && selected === null && first !== null) setSelected(first);
  }, [opening, first, selected]);

  // Search is modal: while it is open the caret stays in its field. Focus a
  // page takes after it opened - a frame answering an earlier way back, say
  // - comes back to the field as soon as that move is done, not on the next
  // drawn frame, which a busy computer may draw late.
  useEffect(() => {
    if (!open) return;
    const own = panel.current;
    const keep = (event: FocusEvent) => {
      if (event.relatedTarget instanceof Node && own?.contains(event.relatedTarget)) return;
      setTimeout(() => {
        if (useShellStore.getState().commandSearchOpen)
          field.current?.querySelector("input")?.focus({ preventScroll: true });
      });
    };
    own?.addEventListener("focusout", keep);
    return () => own?.removeEventListener("focusout", keep);
  }, [open, panel]);

  const choose = (index: number) => {
    const row = rows[index];
    if (!row) return;
    if ("firstMateId" in row) {
      if (row.refusal !== null) return;
      closeCommandSearch();
      void showFirstMate(row.firstMateId, { menu: true });
    } else if ("setting" in row) {
      closeCommandSearch();
      beginPointing();
      useShellStore.setState(settingsPlaceState(row.setting));
    } else if ("cardId" in row) {
      const now = useShellStore.getState();
      const card = now.cards.find((candidate) => candidate.id === row.cardId);
      if (!card || !searchableCard(card) || cardSearchRefusal(card, now.thisMac) !== null) return;
      closeCommandSearch();
      if (now.focusCard(card.id) && now.view !== "home") now.setView("home");
    } else {
      if (row.refusal !== null) return;
      closeCommandSearch();
      runWindowCommand(row.id, "command-search");
    }
  };
  const latest = useRef({ rows, at, choose });
  latest.current = { rows, at, choose };

  // Its keys, while it is open. Captured at the window so the shell's own
  // Escape and dictation key underneath never hear them; typing still
  // reaches the field.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      event.stopPropagation();
      if (event.isComposing) return;
      const { rows: list, at: index, choose: run } = latest.current;
      switch (event.key) {
        case "Escape":
          closeCommandSearch();
          break;
        case "ArrowDown":
        case "ArrowUp": {
          // From the selection as it stands, never as it was last drawn, so
          // two presses that arrive between draws move it twice.
          const step = event.key === "ArrowDown" ? 1 : -1;
          setSelected((current) => {
            const from = list.findIndex((row) => rowIdentity(row) === current);
            const next = list[stepSelection(list.length, from, step)];
            return next ? rowIdentity(next) : null;
          });
          break;
        }
        case "Enter":
          run(index);
          break;
        // Focus stays in the field while search is open.
        case "Tab":
          break;
        default:
          return;
      }
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  useLayoutEffect(() => {
    if (at < 0) return;
    document.getElementById(optionId(at))?.scrollIntoView({ block: "nearest" });
  });

  return (
    <div
      ref={panel}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      data-command-search=""
      style={{
        position: "absolute",
        top: "18%",
        left: 0,
        right: 0,
        // Centred by its margins: the entrance's own scale owns the transform.
        margin: "0 auto",
        width: "min(calc(var(--space-9) * 6), calc(100% - 2 * var(--space-6)))",
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-2)",
        padding: "var(--space-3)",
        background: "var(--bg-2)",
        border: "1px solid var(--line-2)",
        borderRadius: "var(--radius-l)",
        boxShadow: "var(--shadow-2)",
        fontFamily: "var(--font-ui)",
      }}
    >
      <div ref={field}>
        <Input
          size="lg"
          role="combobox"
          aria-label={label}
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={at >= 0 ? optionId(at) : undefined}
          placeholder={label}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setSelected(null);
          }}
        />
      </div>
      <div
        id={listId}
        role="listbox"
        aria-label={
          only === "cards"
            ? m.shellCardSearchGroup()
            : only === "settings"
              ? m.shellSettingSearchGroup()
              : m.shellCommandSearchList()
        }
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-1)",
          maxHeight: "50vh",
          overflowY: "auto",
        }}
      >
        {rows.map((row, index) => {
          const card = "cardId" in row ? row : undefined;
          const setting = "setting" in row ? row : undefined;
          const firstMate = "firstMateId" in row ? row : undefined;
          const command = "id" in row ? row : undefined;
          const previous = rows[index - 1];
          const previousPanel = previous && "panel" in previous ? previous.panel : undefined;
          const heading = setting
            ? index === commands.length + firstMates.length + cards.length
              ? m.shellSettingSearchGroup()
              : undefined
            : card
              ? index === commands.length + firstMates.length
                ? m.shellCardSearchGroup()
                : undefined
              : firstMate
                ? index === commands.length
                  ? m.commandFirstMatesGroup()
                  : undefined
                : command?.panel !== previousPanel
                  ? command?.panel
                  : undefined;
          return (
            <Fragment key={rowIdentity(row)}>
              {heading !== undefined && (
                <div
                  role="presentation"
                  data-command-panel={command?.panel}
                  data-command-cards={card ? "" : undefined}
                  data-command-settings={setting ? "" : undefined}
                  style={{
                    padding: "var(--space-2) var(--space-3) 0",
                    fontSize: "var(--text-xs)",
                    fontWeight: 500,
                    letterSpacing: "var(--tracking-label)",
                    textTransform: "uppercase",
                    color: "var(--fg-3)",
                  }}
                >
                  {heading}
                </div>
              )}
              {/* The field keeps focus and names the chosen row (aria-activedescendant). */}
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: the field's own keys choose and run rows */}
              <div
                id={optionId(index)}
                role="option"
                tabIndex={-1}
                aria-selected={index === at}
                aria-disabled={row.refusal !== null || undefined}
                aria-label={
                  command?.panel === undefined ? undefined : `${command.panel}: ${row.label}`
                }
                data-command={command?.id}
                data-command-card={card?.cardId}
                data-command-setting={setting ? setting.setting.item : undefined}
                data-command-setting-section={setting?.setting.section}
                data-command-first-mate={firstMate?.firstMateId}
                onPointerMove={() => {
                  if (index !== at) setSelected(rowIdentity(row));
                }}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => choose(index)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "var(--space-3)",
                  padding: "var(--space-1) var(--space-3)",
                  minHeight: "calc(var(--space-6) + var(--space-1))",
                  boxSizing: "border-box",
                  borderRadius: "var(--radius-m)",
                  background: index === at ? "var(--accent-dim)" : "transparent",
                  cursor: row.refusal === null ? "pointer" : "default",
                }}
              >
                <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
                  <span
                    style={{
                      fontSize: "var(--text-base)",
                      overflowWrap: "anywhere",
                      color:
                        row.refusal !== null
                          ? "var(--fg-3)"
                          : index === at
                            ? "var(--fg-1)"
                            : "var(--fg-2)",
                    }}
                  >
                    {row.label}
                  </span>
                  {(card ?? setting ?? firstMate) && (
                    <span
                      style={{
                        fontSize: "var(--text-sm)",
                        color: "var(--fg-3)",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {(card ?? setting ?? firstMate)?.context}
                    </span>
                  )}
                  {row.refusal !== null && (
                    <span
                      data-command-refusal=""
                      style={{ fontSize: "var(--text-sm)", color: "var(--fg-3)" }}
                    >
                      {row.refusal}
                    </span>
                  )}
                </span>
                {command?.keys && <KeyCap>{command.keys}</KeyCap>}
              </div>
            </Fragment>
          );
        })}
        {rows.length === 0 && (
          <p
            role="status"
            style={{
              margin: 0,
              padding: "var(--space-2) var(--space-3)",
              fontSize: "var(--text-sm)",
              color: "var(--fg-3)",
            }}
          >
            {m.shellCommandSearchNoMatch()}
          </p>
        )}
      </div>
      <p
        aria-hidden="true"
        style={{
          margin: 0,
          padding: "var(--space-1) var(--space-3) 0",
          fontSize: "var(--text-xs)",
          color: "var(--fg-3)",
        }}
      >
        {only === "settings" ? m.shellSettingSearchHint() : m.shellCommandSearchHint()}
      </p>
      {chosen?.refusal && (
        <span role="status" style={VISUALLY_HIDDEN}>
          {`${chosen.label}: ${chosen.refusal}`}
        </span>
      )}
    </div>
  );
}

/** Read aloud, never drawn. */
const VISUALLY_HIDDEN: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
};
