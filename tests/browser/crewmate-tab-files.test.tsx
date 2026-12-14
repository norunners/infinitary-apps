import type { ChosenFile } from "@shared/attachments";
import { TURN_IMAGES_MAX } from "@shared/cards";
import { COMPOSER_NOTICE_WORDS } from "@shared/composer";
import { CREWMATE_WORDS } from "@shared/crewTranscript";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { CardNote } from "../../src/shared/cardNotes";
import { CREWMATE_FILES_TASK as TASK_ID } from "../fixtures/crewmateTabFiles";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { pastePictures } from "./prompt";
import { stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * The Crewmate tab's box takes pasted, dropped and chosen pictures and files the way a card's
 * reply does, and sends a line of pictures or files with no words; chosen pictures and Point at
 * marks share one message's pictures, as many as the home takes, and a refused line keeps
 * everything in it. What the window sends is read where the core would get it, `inf:task:steer`.
 */

/** A real PNG: a small window drawn on a canvas, as a screenshot the captain would hand over. */
async function screenshotPng(): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(320, 200);
  const draw = canvas.getContext("2d");
  if (!draw) throw new Error("No canvas to draw the picture on");
  draw.fillStyle = "#14161c";
  draw.fillRect(0, 0, 320, 200);
  draw.fillStyle = "#3b82f6";
  draw.fillRect(24, 24, 120, 28);
  draw.fillStyle = "#e5e7eb";
  draw.fillRect(24, 72, 272, 12);
  draw.fillRect(24, 96, 200, 12);
  return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
}

const NOTES = [
  "# Settings, Appearance",
  "",
  "- The Theme row sits under Layout.",
  "- Light and Dark switch at once; nothing restarts.",
  "",
].join("\n");

const base64Of = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

test("pictures and files given to the Crewmate tab's box every way leave as a line with no words; a refused line keeps them", async () => {
  const bridge = fakeBridge(subscribed(await seededHome()));
  const png = await screenshotPng();
  const picture = (name: string) => ({ mimeType: "image/png", data: base64Of(png), name });
  let chosen: ChosenFile[] = [
    { kind: "image", name: "settings-dark.png", mimeType: "image/png", data: png },
    { kind: "text", name: "notes.md", data: new TextEncoder().encode(NOTES) },
  ];
  bridge.answer("inf:files:choose", () => chosen);
  let answer: { ok: true } | { ok: false; text: string } = { ok: true };
  let thrown: string | undefined;
  bridge.answer("inf:task:steer", () => {
    if (thrown) throw new Error(thrown);
    return answer;
  });
  await openSize();
  await openWindow(bridge);
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  useShellStore.getState().openCrewmateView(TASK_ID);
  const field = page.getByRole("textbox", { name: CREWMATE_WORDS.field });
  await expect.element(field).toBeVisible();
  await stageAtRest();
  const box = () => document.querySelector<HTMLElement>("[data-task-crewmate] .fm-crew-box");
  const pictures = () => box()?.querySelectorAll("[data-card-reply-picture]").length ?? 0;
  const fileChips = () =>
    box()?.querySelectorAll("[data-crew-files] > :not([data-card-reply-picture])").length ?? 0;
  const addFiles = page.getByRole("button", { name: m.cardCrewmateAddFiles() });
  const steers = () => bridge.requests("inf:task:steer");
  const sendEmpty = async (count: number) => {
    await userEvent.click(field);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => steers().length).toBe(count);
    await expect.poll(pictures).toBe(0);
    await expect.poll(fileChips).toBe(0);
    return steers()[count - 1];
  };

  // A picture and a text file, chosen with Add files, wait side by side; Enter sends them alone.
  await userEvent.click(addFiles);
  await expect.poll(pictures).toBe(1);
  await expect.poll(fileChips).toBe(1);
  // The captain's ask on this change: pictures and files sit side by side, not stacked.
  const [shown, file] = [
    "[data-card-reply-picture]",
    "[data-crew-files] > :not([data-card-reply-picture])",
  ].map((chip) => box()?.querySelector(chip)?.getBoundingClientRect());
  expect(shown && file && shown.top < file.bottom && file.top < shown.bottom).toBe(true);
  expect(await sendEmpty(1)).toEqual([
    TASK_ID,
    "",
    { images: [picture("settings-dark.png")], files: [{ name: "notes.md", text: NOTES }] },
  ]);

  // A pasted picture alone is a line of one picture.
  const fieldElement = field.element() as HTMLElement;
  pastePictures(fieldElement, png, [{ name: "pasted.png" }]);
  await expect.poll(pictures).toBe(1);
  expect(await sendEmpty(2)).toEqual([TASK_ID, "", { images: [picture("pasted.png")] }]);

  // A picture and a text file dropped anywhere on the box wait there and leave the same way.
  const dropped = new DataTransfer();
  dropped.items.add(new File([png], "dropped.png", { type: "image/png" }));
  dropped.items.add(new File([NOTES], "dropped.md", { type: "text/markdown" }));
  const target = box();
  if (!target) throw new Error("No Crewmate tab box to drop on");
  for (const type of ["dragenter", "dragover", "drop"])
    target.dispatchEvent(
      new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dropped }),
    );
  await expect.poll(pictures).toBe(1);
  await expect.poll(fileChips).toBe(1);
  expect(await sendEmpty(3)).toEqual([
    TASK_ID,
    "",
    { images: [picture("dropped.png")], files: [{ name: "dropped.md", text: NOTES }] },
  ]);

  // Any other file is typed into the line as its path, never a chip.
  chosen = [{ kind: "unsupported", name: "Q3 plan.xlsx", path: "/Users/me/Q3 plan.xlsx" }];
  await userEvent.click(addFiles);
  await expect.element(field).toHaveValue("/Users/me/Q3 plan.xlsx");
  expect(pictures() + fileChips()).toBe(0);
  await userEvent.fill(field, "");

  // A line the core refuses keeps its words, its picture and its file, and says why.
  answer = { ok: false, text: "This task's crewmate has not started yet." };
  chosen = [
    { kind: "image", name: "settings-dark.png", mimeType: "image/png", data: png },
    { kind: "text", name: "notes.md", data: new TextEncoder().encode(NOTES) },
  ];
  await userEvent.click(addFiles);
  await expect.poll(pictures).toBe(1);
  await expect.poll(fileChips).toBe(1);
  await userEvent.fill(field, "Match this picture");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => steers().length).toBe(4);
  expect(steers()[3]).toEqual([
    TASK_ID,
    "Match this picture",
    { images: [picture("settings-dark.png")], files: [{ name: "notes.md", text: NOTES }] },
  ]);
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("This task's crewmate has not started yet.");
  expect(pictures()).toBe(1);
  expect(fileChips()).toBe(1);
  await expect.element(field).toHaveValue("Match this picture");
  // A reason the view or its home throws, such as an update it needs, is said as given.
  thrown = "Update Infinitary on the other Mac before pictures or files go from the Crewmate tab.";
  await userEvent.click(field);
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => steers().length).toBe(5);
  await expect.element(page.getByRole("alert")).toHaveTextContent(thrown);
  expect(pictures()).toBe(1);
  expect(fileChips()).toBe(1);
  thrown = undefined;
  answer = { ok: true };
  await userEvent.click(field);
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => steers().length).toBe(6);
  await expect.poll(pictures).toBe(0);
  await expect.element(field).toHaveValue("");

  // Beside two pictures marked with Point at on the task's page, the box takes the pictures one
  // message carries, as a card's reply does (docs/composer.md, "Paste and limits"): on a view of a
  // home that takes no whole set, the marks leave room for two; where the first mate lives, the box
  // takes a whole set.
  const { pageQueue, rememberMarked } = await import("../../src/renderer/src/cards/markedPictures");
  const queue = pageQueue(TASK_ID);
  const marks: CardNote[] = [1, 2].map((start) => ({
    start,
    key: `img:${start}`,
    kind: "picture",
    excerpt: `Page picture ${start}`,
    comment: "This part",
    line: start,
    place: { width: 320, height: 200, box: { x: 20, y: 20, width: 80, height: 40 } },
  }));
  for (const [index, mark] of marks.entries())
    rememberMarked(queue, mark, {
      // Two pictures of the page: marks group by the picture they were made on.
      src: `data:image/png;base64,${base64Of(png)}#${index + 1}`,
      alt: `Page picture ${index + 1}`,
      width: 320,
      height: 200,
    });
  useShellStore.setState((s) => ({ replyNotes: { ...s.replyNotes, [queue]: marks } }));
  const step = (index: number) => ({
    kind: "image" as const,
    name: `step-${index + 1}.png`,
    mimeType: "image/png" as const,
    data: png,
  });
  const here = useShellStore.getState().thisMac;
  useShellStore.setState({
    thisMac: {
      role: "view",
      // i18n-exempt: a test's stand-in computer name, never drawn for a person
      name: "Studio",
      address: "studio.local",
      joinedAt: 1_000,
      contact: "in-reach",
      readOnly: null,
      heardAt: 2_000,
      caughtUp: 0,
      // A view offers the box's files only when its home's welcome said it reads them.
      crewmateFiles: true,
    },
  });
  chosen = [0, 1, 2].map(step);
  await userEvent.click(addFiles);
  await expect.poll(pictures).toBe(TURN_IMAGES_MAX - marks.length);
  await expect.element(page.getByText(COMPOSER_NOTICE_WORDS["pictures-max"])).toBeVisible();

  useShellStore.setState({ thisMac: here });
  chosen = [2].map(step);
  await userEvent.click(addFiles);
  await expect.poll(pictures).toBe(3);
  expect(document.querySelector('[data-composer-notice="pictures-budget"]')).toBeNull();
});
