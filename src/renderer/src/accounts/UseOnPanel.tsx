import { formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type React from "react";
import { useEffect, useId, useRef, useState } from "react";
import type { RowMenuItem } from "../design";
import { Button } from "../design";
import { useRestLabel } from "../design/core/restLabel";
import { focusWithRing } from "../design/focus";

/**
 * Use on (docs/subscriptions-tab.md, "Use on"): the menu item, the quiet tag
 * a limited row shows and the checklist that opens under the row. Absent
 * `useOn` is All projects; a list names the projects by id.
 */

export type UseOnProject = { id: string; name: string };

/** What a row needs to offer Use on; `off` dims the item, saying why. */
export type UseOnOffer = {
  projects: readonly UseOnProject[];
  onSave: (projects: string[] | null) => Promise<unknown>;
  off?: string;
};

/** The row menu's Use on item, its detail saying what it is set to now. */
export function menuItemForUseOn(
  useOn: readonly string[] | undefined,
  onSelect: () => void,
  off?: string,
): RowMenuItem {
  return {
    id: "use-on",
    label: m.settingsSubscriptionsMenuUseOn(),
    detail:
      off ??
      (useOn === undefined
        ? m.settingsSubscriptionsUseOnAll()
        : m.settingsSubscriptionsUseOnCount({ count: useOn.length })),
    ...(off ? { disabled: true } : {}),
    onSelect,
  };
}

/** The names a limited account's projects go by, a project gone since saved left out. */
function namesOf(useOn: readonly string[], projects: readonly UseOnProject[]): string[] {
  return useOn.flatMap((id) => {
    const project = projects.find((entry) => entry.id === id);
    return project ? [project.name] : [];
  });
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
};

/** The quiet tag beside a limited account's name; nothing on All projects. */
export function UseOnTag({
  useOn,
  projects,
}: {
  useOn: readonly string[] | undefined;
  projects: readonly UseOnProject[];
}) {
  const names = useOn ? namesOf(useOn, projects) : [];
  const words = useOn
    ? names.length > 0
      ? m.settingsSubscriptionsUseOnTagTitle({ projects: formatList(names) })
      : m.settingsSubscriptionsUseOnCount({ count: useOn.length })
    : "";
  const rest = useRestLabel(words, { fact: true });
  if (!useOn) return null;
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a fact shown on rest is a stop of its own, so the keyboard reads it as the pointer does
    <span role="img" aria-label={words} tabIndex={0} {...rest} data-use-on-tag="" style={TAG}>
      {m.settingsSubscriptionsUseOnCount({ count: useOn.length })}
    </span>
  );
}

/**
 * The checklist under a row: All projects or Selected projects, and while
 * Selected, one box per project. Escape or Cancel closes it unsaved; Save
 * is off until Selected names at least one project.
 */
export function UseOnPanel({
  account,
  useOn,
  offer,
  onClose,
  framed = false,
}: {
  account: string;
  useOn: readonly string[] | undefined;
  offer: UseOnOffer;
  onClose: () => void;
  /** Its row's frame draws its box and indent (`.fm-subs-panel`), so it draws none of its own. */
  framed?: boolean;
}) {
  const [selected, setSelected] = useState(useOn !== undefined);
  const [chosen, setChosen] = useState<string[]>(() => [...(useOn ?? [])]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = useId();
  const first = useRef<HTMLInputElement>(null);
  // Where focus was when the checklist opened, the row's menu button, so
  // closing it puts focus back there rather than on the page.
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    opener.current = document.activeElement;
    if (first.current) focusWithRing(first.current);
  }, []);
  const close = () => {
    onClose();
    const back = opener.current;
    if (back instanceof HTMLElement && back.isConnected) focusWithRing(back);
  };
  const empty = selected && chosen.length === 0;
  const save = () => {
    if (empty || saving) return;
    setSaving(true);
    setError(null);
    offer
      .onSave(selected ? offer.projects.map((p) => p.id).filter((id) => chosen.includes(id)) : null)
      .then(close, (caught: unknown) => {
        setSaving(false);
        setError(caught instanceof Error ? caught.message : String(caught));
      });
  };
  const keys = (event: React.KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    close();
  };
  const label = { display: "flex", gap: "var(--space-2)", alignItems: "center" } as const;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape anywhere in the checklist closes it, as in a dialog
    <div
      data-use-on={account}
      onKeyDown={keys}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-2)",
        ...(framed ? {} : { padding: "8px 18px 12px", background: "var(--bg-1)" }),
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
          {m.settingsSubscriptionsUseOnLegend({ account })}
        </legend>
        <label style={label}>
          <input
            ref={first}
            type="radio"
            name={name}
            checked={!selected}
            onChange={() => setSelected(false)}
          />
          {m.settingsSubscriptionsUseOnAll()}
        </label>
        <label style={label}>
          <input type="radio" name={name} checked={selected} onChange={() => setSelected(true)} />
          {m.settingsSubscriptionsUseOnSelected()}
        </label>
      </fieldset>
      {selected && (
        <fieldset
          data-use-on-projects=""
          aria-label={m.settingsSubscriptionsUseOnProjects()}
          style={{
            margin: 0,
            padding: "0 0 0 22px",
            border: "none",
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-1)",
          }}
        >
          {offer.projects.map((project) => (
            <label key={project.id} style={label} data-use-on-project={project.id}>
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
              {project.name}
            </label>
          ))}
        </fieldset>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <Button
          variant="primary"
          size="sm"
          onClick={save}
          off={empty}
          note={empty ? m.settingsSubscriptionsUseOnNone() : undefined}
          pending={saving}
        >
          {m.settingsSubscriptionsUseOnSave()}
        </Button>
        <Button variant="ghost" size="sm" onClick={close}>
          {m.settingsSubscriptionsUseOnCancel()}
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

/**
 * The projects a Use on checklist offers: every project not archived, by
 * name, read once when the list opens; an archived one stays while an
 * account still names it, so unticking it is possible.
 */
export function useUseOnProjects(): readonly (UseOnProject & { archived: boolean })[] {
  const [projects, setProjects] = useState<readonly (UseOnProject & { archived: boolean })[]>([]);
  useEffect(() => {
    let live = true;
    void window.infinitary.projects.list().then(
      (list) => {
        if (live)
          setProjects(
            list.map((project) => ({
              id: project.id,
              name: project.name,
              archived: project.archived,
            })),
          );
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  return projects;
}

/**
 * The save one account's checklist sends: the write's own refusal rejects, so
 * the checklist stays open with its words, and `reread` reads the account
 * list again only once the write is saved.
 */
export function savingUseOn(
  write: (projects: string[] | null) => Promise<unknown>,
  reread: () => Promise<unknown>,
): UseOnOffer["onSave"] {
  return (projects) => write(projects).then(reread);
}

/** The projects one account's checklist lists: the open ones and any archived one it names. */
export function choicesForUseOn(
  projects: readonly (UseOnProject & { archived: boolean })[],
  useOn: readonly string[] | undefined,
): UseOnProject[] {
  return projects
    .filter((project) => !project.archived || useOn?.includes(project.id))
    .map(({ id, name }) => ({ id, name }));
}
