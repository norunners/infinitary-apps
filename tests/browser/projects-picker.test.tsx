import * as m from "@shared/i18n/messages.generated";
import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { type PickerProject, ProjectsPicker } from "../../src/renderer/src/settings/ProjectsPicker";

// The captain's reply on the plan (INF-12223): "we should assume people can
// have 50-100 projects, so the UI needs to be more scalable than a dropdown
// ... and i want to make it easy to say "apply to every project" without
// the user having to click every single project manually". The picker is
// driven here with a hundred projects, by keys as docs/keyboard.md asks.

/** A hundred projects as a person names them: a word, a number, and a key. */
const PROJECTS: PickerProject[] = Array.from({ length: 100 }, (_, index) => {
  const n = index + 1;
  const kind = ["api", "site", "docs", "mobile"][index % 4];
  return { id: `proj-${n}`, name: `${kind}-${n}`, key: `P${String(n).padStart(3, "0")}` };
});

function Harness({ saved, saves }: { saved: string[] | undefined; saves: (string[] | null)[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" data-opener="" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <ProjectsPicker
          name="tasks"
          legend="Show Tasks in"
          projects={PROJECTS}
          saved={saved}
          onSave={async (projects) => {
            saves.push(projects);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

function mounted() {
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  const q = <T extends Element>(selector: string) => mount.querySelector<T>(selector);
  const rows = () => [...mount.querySelectorAll<HTMLElement>("[data-projects-picker-project]")];
  const box = (id: string) =>
    q<HTMLInputElement>(`[data-projects-picker-project="${id}"] input[type="checkbox"]`);
  const count = () => q("[data-projects-picker-count]")?.textContent;
  const open = async () => {
    q<HTMLElement>("[data-opener]")?.focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => q("[data-projects-picker]")).not.toBeNull();
  };
  const done = () => {
    root.unmount();
    mount.remove();
  };
  return { mount, root, q, rows, box, count, open, done };
}

test("picks two of a hundred projects by search and keys, keeps a hidden pick chosen, and saves the list", async () => {
  const saves: (string[] | null)[] = [];
  const view = mounted();
  try {
    flushSync(() => view.root.render(<Harness saved={undefined} saves={saves} />));
    await view.open();
    // All projects is the default and where focus lands; Save needs no ticks there.
    expect(document.activeElement).toBe(view.q("[data-projects-picker-all]"));
    expect(view.q("[data-projects-picker-search]")).toBeNull();

    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => view.q("[data-projects-picker-search]")).not.toBeNull();
    expect(view.rows()).toHaveLength(100);
    expect(view.count()).toBe(m.projectsPickerCount({ count: 0, total: "100" }));
    expect(view.q("[data-projects-picker-save]")?.getAttribute("aria-disabled")).toBe("true");

    // Search by key, tick the one match; then by name, tick another.
    await userEvent.click(view.q<HTMLInputElement>("[data-projects-picker-search]") as Element);
    await userEvent.keyboard("P042");
    await expect
      .poll(() => view.rows().map((row) => row.dataset.projectsPickerProject))
      .toEqual(["proj-42"]);
    view.box("proj-42")?.focus();
    await userEvent.keyboard(" ");
    await userEvent.clear(view.q<HTMLInputElement>("[data-projects-picker-search]") as Element);
    await userEvent.keyboard("mobile-8");
    await expect
      .poll(() => view.rows().map((row) => row.dataset.projectsPickerProject))
      .toEqual(["proj-8", "proj-80", "proj-84", "proj-88"]);
    view.box("proj-80")?.focus();
    await userEvent.keyboard(" ");
    // proj-42 is hidden by this search and stays chosen.
    expect(view.count()).toBe(m.projectsPickerCount({ count: 2, total: "100" }));

    view.q<HTMLElement>("[data-projects-picker-save]")?.focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => saves).toEqual([["proj-42", "proj-80"]]);
    await expect.poll(() => view.q("[data-projects-picker]")).toBeNull();
    expect(document.activeElement).toBe(view.q("[data-opener]"));
  } finally {
    view.done();
  }
});

test("Select all shown ticks every match at once, Clear unticks them, and All projects saves every project", async () => {
  const saves: (string[] | null)[] = [];
  const view = mounted();
  try {
    flushSync(() => view.root.render(<Harness saved={["proj-3", "proj-gone"]} saves={saves} />));
    await view.open();
    // A saved list opens on Selected projects, its projects first.
    expect(view.q<HTMLInputElement>("[data-projects-picker-selected]")?.checked).toBe(true);
    expect(view.rows()[0]?.dataset.projectsPickerProject).toBe("proj-3");
    // The gone project's id is neither listed nor counted.
    expect(view.count()).toBe(m.projectsPickerCount({ count: 1, total: "100" }));

    await userEvent.click(view.q<HTMLInputElement>("[data-projects-picker-search]") as Element);
    await userEvent.keyboard("api");
    await expect.poll(() => view.rows()).toHaveLength(25);
    await userEvent.click(view.q("[data-projects-picker-select-shown]") as Element);
    expect(view.count()).toBe(m.projectsPickerCount({ count: 26, total: "100" }));
    await userEvent.click(view.q("[data-projects-picker-clear]") as Element);
    expect(view.count()).toBe(m.projectsPickerCount({ count: 0, total: "100" }));
    expect(view.q("[data-projects-picker-save]")?.getAttribute("aria-disabled")).toBe("true");

    // Every project at once, without ticking any.
    await userEvent.click(view.q("[data-projects-picker-all]") as Element);
    await userEvent.click(view.q("[data-projects-picker-save]") as Element);
    await expect.poll(() => saves).toEqual([null]);
  } finally {
    view.done();
  }
});

test("Escape closes the picker unsaved and gives focus back to what opened it", async () => {
  const saves: (string[] | null)[] = [];
  const view = mounted();
  try {
    flushSync(() => view.root.render(<Harness saved={["proj-3"]} saves={saves} />));
    await view.open();
    view.box("proj-3")?.focus();
    await userEvent.keyboard(" ");
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => view.q("[data-projects-picker]")).toBeNull();
    expect(document.activeElement).toBe(view.q("[data-opener]"));
    expect(saves).toEqual([]);
  } finally {
    view.done();
  }
});
