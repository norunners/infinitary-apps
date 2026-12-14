import * as m from "@shared/i18n/messages.generated";
import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import {
  choicesForUseOn,
  savingUseOn,
  UseOnPanel,
} from "../../src/renderer/src/accounts/UseOnPanel";

// docs/keyboard.md, "A new feature": the account Use on picker works from
// the keyboard alone. It opens with focus on its checked choice, All
// projects here; Selected projects and a project are picked by keys past
// the search and its two buttons, Save sends that list, and Escape closes
// it unsaved with focus back on what opened it.

const PROJECTS = [
  { id: "proj-acme", name: "acme-api", key: "ACME" },
  { id: "proj-web", name: "website", key: "WEB" },
];

function Harness({ saves }: { saves: (string[] | null)[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" data-opener="" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <UseOnPanel
          account="you@acme.example"
          useOn={undefined}
          offer={{
            projects: PROJECTS,
            onSave: async (projects) => {
              saves.push(projects);
            },
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

test("the Use on picker takes focus, picks and saves by keys, and Escape gives focus back unsaved", async () => {
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  const saves: (string[] | null)[] = [];
  const opener = () => mount.querySelector<HTMLElement>("[data-opener]");
  const radio = (label: string) =>
    [...mount.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
      (input) => input.parentElement?.textContent === label,
    );
  try {
    flushSync(() => root.render(<Harness saves={saves} />));

    // Escape closes it unsaved and focus returns to the opener.
    opener()?.focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.activeElement === radio(m.projectsPickerAll())).toBe(true);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => mount.querySelector("[data-use-on]")).toBeNull();
    expect(document.activeElement).toBe(opener());
    expect(saves).toEqual([]);

    // Arrow to Selected projects, tick the first project, Save.
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.activeElement === radio(m.projectsPickerAll())).toBe(true);
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => radio(m.projectsPickerSelected())?.checked).toBe(true);
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement?.hasAttribute("data-projects-picker-search")).toBe(true);
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement?.textContent).toBe(m.projectsPickerSelectShown());
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement?.textContent).toBe(m.projectsPickerClear());
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement?.closest("[data-projects-picker-project]")?.textContent).toBe(
      "acme-apiACME",
    );
    await userEvent.keyboard(" ");
    await userEvent.keyboard("{Tab}{Tab}");
    expect(document.activeElement?.textContent).toContain(m.projectsPickerSave());
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => saves).toEqual([["proj-acme"]]);
    await expect.poll(() => mount.querySelector("[data-use-on]")).toBeNull();
    expect(document.activeElement).toBe(opener());
  } finally {
    root.unmount();
    mount.remove();
  }
});

// The captain's account Use on ask (docs/subscriptions-tab.md, "Use on"): a save this Mac's
// account refused keeps the picker open with the refusal's words and reads no list; a save
// that went through closes it and reads the account list again.
test("a refused save keeps the picker open with its words, and a saved one reads the list again", async () => {
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  let refuse = true;
  const rereads: number[] = [];
  const onSave = savingUseOn(
    async () => {
      if (refuse) throw new Error("This account is no longer connected.");
    },
    async () => {
      rereads.push(1);
    },
  );
  const allChoice = () =>
    [...mount.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
      (input) => input.parentElement?.textContent === m.projectsPickerAll(),
    );
  const save = () =>
    [...mount.querySelectorAll("button")].find((button) =>
      button.textContent?.includes(m.projectsPickerSave()),
    );
  let closed = false;
  try {
    flushSync(() =>
      root.render(
        <UseOnPanel
          account="you@acme.example"
          useOn={["proj-acme"]}
          offer={{ projects: PROJECTS, onSave }}
          onClose={() => {
            closed = true;
          }}
        />,
      ),
    );
    await expect.poll(() => allChoice()).toBeTruthy();
    allChoice()?.click();
    save()?.click();
    await expect
      .poll(() => mount.textContent?.includes("This account is no longer connected."))
      .toBe(true);
    expect(closed).toBe(false);
    expect(rereads).toEqual([]);

    refuse = false;
    save()?.click();
    await expect.poll(() => closed).toBe(true);
    expect(rereads).toEqual([1]);
  } finally {
    root.unmount();
    mount.remove();
  }
});

// Use on moves onto the shared projects picker (INF-12223's plan, piece 4, from the captain's
// reply "we should assume people can have 50-100 projects, so the UI needs to be more scalable
// than a dropdown"): with a hundred projects, a search and Select all shown pick a group of
// them, and Save sends Use on's own list, keeping an archived project the account names while
// dropping one removed since, as docs/subscriptions-tab.md, "Use on", says.
test("a search and Select all shown pick a group of a hundred projects for Use on", async () => {
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  const kinds = ["api", "site", "docs", "mobile"];
  const listed = [
    ...Array.from({ length: 100 }, (_, index) => ({
      id: `proj-${index + 1}`,
      name: `${kinds[index % 4]}-${index + 1}`,
      key: `P${String(index + 1).padStart(3, "0")}`,
      archived: false,
    })),
    { id: "proj-old-site", name: "old-site", key: "OLD", archived: true },
    { id: "proj-old-docs", name: "old-docs", key: "OLDD", archived: true },
  ];
  const useOn = ["proj-old-site", "proj-removed"];
  const saves: (string[] | null)[] = [];
  const q = <T extends Element>(selector: string) => mount.querySelector<T>(selector);
  const count = () => q("[data-projects-picker-count]")?.textContent;
  const rows = () => mount.querySelectorAll("[data-projects-picker-project]").length;
  try {
    flushSync(() =>
      root.render(
        <UseOnPanel
          account="you@acme.example"
          useOn={useOn}
          offer={{
            projects: choicesForUseOn(listed, useOn),
            onSave: async (projects) => {
              saves.push(projects);
            },
          }}
          onClose={() => {}}
        />,
      ),
    );
    // The archived project the account names is listed and counted; the removed one is neither.
    await expect.poll(() => count()).toBe(m.projectsPickerCount({ count: 1, total: "101" }));
    expect(rows()).toBe(101);

    q<HTMLInputElement>("[data-projects-picker-search]")?.focus();
    await userEvent.keyboard("docs");
    await expect.poll(() => rows()).toBe(25);
    q<HTMLButtonElement>("[data-projects-picker-select-shown]")?.click();
    await expect.poll(() => count()).toBe(m.projectsPickerCount({ count: 26, total: "101" }));

    q<HTMLButtonElement>("[data-projects-picker-save]")?.click();
    const docs = listed
      .filter((project) => !project.archived && project.name.startsWith("docs-"))
      .map((project) => project.id);
    await expect.poll(() => saves).toEqual([[...docs, "proj-old-site"]]);
  } finally {
    root.unmount();
    mount.remove();
  }
});
