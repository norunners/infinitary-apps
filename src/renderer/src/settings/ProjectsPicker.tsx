import { formatList, formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type React from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "../design";
import { useRestLabel } from "../design/core/restLabel";
import { focusWithRing } from "../design/focus";

/**
 * The projects picker (the design skill's
 * `components/core/ProjectsPicker.prompt.md`): which projects a setting
 * applies to, opened under the row it sets. All projects is the default and
 * one click, covering projects added later too; Selected projects opens a
 * search by name or key, a count, Select all shown, Clear and a scrolling
 * list with the chosen projects first. A chosen project stays chosen while
 * the search hides it. Save is off until Selected names a project, and
 * Escape or Cancel closes it unsaved. Built for a hundred projects; Settings
 * → Panels and an account's Use on (`../accounts/UseOnPanel.tsx`) both open it.
 */

export type PickerProject = { id: string; name: string; key: string };

/** Projects whose name or key holds the search's words, any case. */
export function matchingProjects(
  projects: readonly PickerProject[],
  search: string,
): PickerProject[] {
  const words = search.trim().toLowerCase();
  if (words === "") return [...projects];
  return projects.filter(
    (project) =>
      project.name.toLowerCase().includes(words) || project.key.toLowerCase().includes(words),
  );
}

/**
 * The list's order, fixed when the picker opens so a tick never moves a row
 * under the pointer: the chosen projects first, each group in the order
 * given.
 */
export function pickerOrder(
  projects: readonly PickerProject[],
  chosen: readonly string[],
): PickerProject[] {
  const picked = new Set(chosen);
  return [
    ...projects.filter((project) => picked.has(project.id)),
    ...projects.filter((project) => !picked.has(project.id)),
  ];
}

/**
 * What Save sends: null for All projects, else the chosen projects the
 * picker lists, in its order, then each saved id it does not list (a
 * project archived or removed since), which is kept as saved.
 */
export function pickedProjects(
  selected: boolean,
  chosen: readonly string[],
  projects: readonly PickerProject[],
  saved: readonly string[] | undefined,
): string[] | null {
  if (!selected) return null;
  const listed = new Set(projects.map((project) => project.id));
  const picked = new Set(chosen);
  return [
    ...projects.filter((project) => picked.has(project.id)).map((project) => project.id),
    ...(saved ?? []).filter((id) => !listed.has(id)),
  ];
}

const LIST_MAX_HEIGHT = 240;

export function ProjectsPicker({
  name,
  legend,
  projects,
  saved,
  onSave,
  onClose,
}: {
  /** What the picker sets, for its data attribute. */
  name: string;
  /** The question it asks, naming what it sets ("Show Tasks in"). */
  legend: string;
  /**
   * The projects it offers: every project not archived, plus any archived
   * one the caller keeps listed so it can be unticked, as Use on does.
   */
  projects: readonly PickerProject[];
  /** The saved list, or undefined for All projects. */
  saved: readonly string[] | undefined;
  /** Saves null for All projects or the list; a rejection keeps it open with its words. */
  onSave: (projects: string[] | null) => Promise<unknown> | undefined;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState(saved !== undefined);
  const [chosen, setChosen] = useState<string[]>(() => [...(saved ?? [])]);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const group = useId();
  const allRadio = useRef<HTMLInputElement>(null);
  const selectedRadio = useRef<HTMLInputElement>(null);
  // Where focus was when the picker opened, the row or its button, so
  // closing it puts focus back there rather than on the page.
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    opener.current = document.activeElement;
    // The radio checked as it opens, where Space keeps the saved choice rather than switching it.
    const checked = selectedRadio.current?.checked ? selectedRadio.current : allRadio.current;
    if (checked) focusWithRing(checked);
  }, []);
  // From the saved list, not the ticks, so a tick never moves a row.
  const ordered = useMemo(() => pickerOrder(projects, saved ?? []), [projects, saved]);
  const shown = matchingProjects(ordered, search);
  const listed = new Set(projects.map((project) => project.id));
  const count = chosen.filter((id) => listed.has(id)).length;
  const empty = selected && count === 0;
  const close = () => {
    onClose();
    const back = opener.current;
    if (back instanceof HTMLElement && back.isConnected) focusWithRing(back);
  };
  const save = () => {
    if (empty || saving) return;
    setSaving(true);
    setError(null);
    Promise.resolve(onSave(pickedProjects(selected, chosen, projects, saved))).then(
      close,
      (caught: unknown) => {
        setSaving(false);
        setError(caught instanceof Error ? caught.message : String(caught));
      },
    );
  };
  const keys = (event: React.KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  const label = { display: "flex", gap: "var(--space-2)", alignItems: "center" } as const;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape anywhere in the picker closes it, as in a dialog
    <div
      data-projects-picker={name}
      onKeyDown={keys}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-2)",
        fontSize: "var(--text-sm)",
        color: "var(--fg-1)",
      }}
    >
      <fieldset style={{ margin: 0, padding: 0, border: "none", display: "flex", gap: 16 }}>
        <legend
          style={{
            padding: 0,
            paddingBottom: "var(--space-1)",
            fontWeight: 500,
            color: "var(--fg-1)",
          }}
        >
          {legend}
        </legend>
        <label style={label}>
          <input
            ref={allRadio}
            type="radio"
            name={group}
            data-projects-picker-all=""
            checked={!selected}
            onChange={() => setSelected(false)}
          />
          {m.projectsPickerAll()}
        </label>
        <label style={label}>
          <input
            ref={selectedRadio}
            type="radio"
            name={group}
            data-projects-picker-selected=""
            checked={selected}
            onChange={() => setSelected(true)}
          />
          {m.projectsPickerSelected()}
        </label>
      </fieldset>
      {selected && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-2)",
            paddingInlineStart: 22,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
            <input
              type="search"
              data-projects-picker-search=""
              aria-label={m.projectsPickerSearch()}
              placeholder={m.projectsPickerSearch()}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              style={{
                flex: 1,
                minWidth: 0,
                fontFamily: "var(--font-ui)",
                fontSize: "var(--text-sm)",
                color: "var(--fg-1)",
                background: "var(--surface-input)",
                border: "1px solid var(--line-1)",
                borderRadius: "var(--radius-s)",
                padding: "var(--space-1) var(--space-2)",
              }}
            />
            <span
              data-projects-picker-count=""
              aria-live="polite"
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: 11,
                color: "var(--fg-3)",
                whiteSpace: "nowrap",
              }}
            >
              {m.projectsPickerCount({ count, total: formatNumber(projects.length) })}
            </span>
          </div>
          <div style={{ display: "flex", gap: "var(--space-2)" }}>
            <Button
              variant="ghost"
              size="sm"
              data-projects-picker-select-shown=""
              off={shown.length === 0}
              onClick={() =>
                setChosen((current) => [
                  ...current,
                  ...shown.map((project) => project.id).filter((id) => !current.includes(id)),
                ])
              }
            >
              {m.projectsPickerSelectShown()}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              data-projects-picker-clear=""
              off={count === 0}
              onClick={() => setChosen((current) => current.filter((id) => !listed.has(id)))}
            >
              {m.projectsPickerClear()}
            </Button>
          </div>
          <fieldset
            data-projects-picker-list=""
            aria-label={m.projectsPickerList()}
            style={{
              margin: 0,
              padding: "var(--space-1) 0",
              border: "none",
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-1)",
              maxHeight: LIST_MAX_HEIGHT,
              overflowY: "auto",
            }}
          >
            {shown.length === 0 && (
              <span style={{ color: "var(--fg-3)" }}>{m.projectsPickerNoMatch()}</span>
            )}
            {shown.map((project) => (
              <label key={project.id} style={label} data-projects-picker-project={project.id}>
                <input
                  type="checkbox"
                  checked={chosen.includes(project.id)}
                  onChange={(event) =>
                    setChosen((current) =>
                      event.target.checked
                        ? [...current, project.id]
                        : current.filter((id) => id !== project.id),
                    )
                  }
                />
                <span
                  style={{
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    minWidth: 0,
                  }}
                >
                  {project.name}
                </span>
                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: 11,
                    color: "var(--fg-3)",
                    flexShrink: 0,
                  }}
                >
                  {project.key}
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <Button
          variant="primary"
          size="sm"
          data-projects-picker-save=""
          onClick={save}
          off={empty}
          note={empty ? m.projectsPickerNone() : undefined}
          pending={saving}
        >
          {m.projectsPickerSave()}
        </Button>
        <Button variant="ghost" size="sm" data-projects-picker-cancel="" onClick={close}>
          {m.projectsPickerCancel()}
        </Button>
        {error && (
          <span role="alert" style={{ color: "var(--danger)" }}>
            {error}
          </span>
        )}
      </div>
    </div>
  );
}

const TAG: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 11,
  color: "var(--fg-3)",
  border: "1px solid var(--line-1)",
  borderRadius: "var(--radius-s)",
  padding: "0 6px",
  whiteSpace: "nowrap",
  lineHeight: 1.5,
  flexShrink: 0,
};

/**
 * Use on's quiet tag for a setting on Selected projects: how many it names,
 * saying which on rest; nothing on All projects. A project archived or
 * removed since is left out of both, as the setting ignores it.
 */
export function ProjectsTag({
  saved,
  names,
}: {
  saved: readonly string[] | undefined;
  /** Each listed project's name by id. */
  names: ReadonlyMap<string, string>;
}) {
  const live = (saved ?? []).flatMap((id) => {
    const name = names.get(id);
    return name === undefined ? [] : [name];
  });
  const words = saved ? m.projectsTagTitle({ projects: formatList(live) }) : "";
  const rest = useRestLabel(words, { fact: true });
  if (!saved) return null;
  return (
    <span role="img" aria-label={words} tabIndex={-1} {...rest} data-projects-tag="" style={TAG}>
      {m.projectsTagCount({ count: live.length })}
    </span>
  );
}

/**
 * The projects a picker offers, read once when it mounts: every project not
 * archived, by name and key, and every project's name by id for the tag.
 */
export function usePickerProjects(): {
  offered: readonly PickerProject[];
  names: ReadonlyMap<string, string>;
} {
  const [read, setRead] = useState<{
    offered: readonly PickerProject[];
    names: ReadonlyMap<string, string>;
  }>({ offered: [], names: new Map() });
  useEffect(() => {
    let live = true;
    void window.infinitary.projects.list().then(
      (list) => {
        if (!live) return;
        const open = list.filter((project) => !project.archived);
        setRead({
          offered: open.map(({ id, name, key }) => ({ id, name, key })),
          names: new Map(open.map((project) => [project.id, project.name])),
        });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  return read;
}
