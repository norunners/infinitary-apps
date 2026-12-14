import { formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type React from "react";
import { useEffect, useState } from "react";
import type { RowMenuItem } from "../design";
import { useRestLabel } from "../design/core/restLabel";
import { type PickerProject, ProjectsPicker } from "../settings/ProjectsPicker";

/**
 * Use on (docs/subscriptions-tab.md, "Use on"): the menu item, the quiet tag
 * a limited row shows and the projects picker that opens under the row. Absent
 * `useOn` is All projects; a list names the projects by id.
 */

export type UseOnProject = PickerProject;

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
 * The picker under a row: the shared projects picker
 * (`../settings/ProjectsPicker.tsx`) asking where to use this account. Its
 * list is the offer's, so an archived project the account still names is
 * listed and can be unticked. A saved id the offer does not list, a project
 * removed since, is dropped on Save, as Use on always has.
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
  const save = (projects: string[] | null) => {
    if (projects === null) return offer.onSave(null);
    const offered = new Set(offer.projects.map((project) => project.id));
    return offer.onSave(projects.filter((id) => offered.has(id)));
  };
  return (
    <div
      data-use-on={account}
      style={framed ? undefined : { padding: "8px 18px 12px", background: "var(--bg-1)" }}
    >
      <ProjectsPicker
        name="use-on"
        legend={m.settingsSubscriptionsUseOnLegend({ account })}
        projects={offer.projects}
        saved={useOn}
        onSave={save}
        onClose={onClose}
      />
    </div>
  );
}

/**
 * The projects a Use on picker offers: every project not archived, by
 * name and key, read once when the list opens; an archived one stays while an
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
              key: project.key,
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
 * The save one account's picker sends: the write's own refusal rejects, so
 * the picker stays open with its words, and `reread` reads the account
 * list again only once the write is saved.
 */
export function savingUseOn(
  write: (projects: string[] | null) => Promise<unknown>,
  reread: () => Promise<unknown>,
): UseOnOffer["onSave"] {
  return (projects) => write(projects).then(reread);
}

/** The projects one account's picker lists: the open ones and any archived one it names. */
export function choicesForUseOn(
  projects: readonly (UseOnProject & { archived: boolean })[],
  useOn: readonly string[] | undefined,
): UseOnProject[] {
  return projects
    .filter((project) => !project.archived || useOn?.includes(project.id))
    .map(({ id, name, key }) => ({ id, name, key }));
}
