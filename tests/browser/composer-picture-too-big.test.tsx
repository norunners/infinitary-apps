import { TURN_IMAGE_MAX_BYTES } from "@shared/cards";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { messageBox } from "./prompt";
import { openWindow } from "./window";

/**
 * Outside issue #404: a picture over 5 MB, pasted or dropped on the message
 * box, is refused, and its notice must say the picture was not added and
 * name 5 MB as each picture's limit, not as the picture's size. The draft
 * stays and nothing is sent.
 */

/** A real PNG over 5 MB: a noisy screenshot-sized picture that compresses poorly. */
async function bigPng(): Promise<File> {
  const width = 1600;
  const height = 1200;
  const canvas = new OffscreenCanvas(width, height);
  const draw = canvas.getContext("2d");
  if (!draw) throw new Error("No canvas");
  const pixels = draw.createImageData(width, height);
  let seed = 404;
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    pixels.data[i] = seed & 0xff;
    pixels.data[i + 1] = (seed >> 8) & 0xff;
    pixels.data[i + 2] = (seed >> 16) & 0xff;
    pixels.data[i + 3] = 255;
  }
  draw.putImageData(pixels, 0, 0);
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return new File([await blob.arrayBuffer()], "screenshot.png", { type: "image/png" });
}

const DRAFT = "Here is the screenshot of the stuck card";
const SAID = "That picture is too large, so it was not added. Each picture can be up to 5 MB.";
const notice = () =>
  document.querySelector<HTMLElement>('[data-composer-notice="picture-too-big"]');
const chips = () => document.querySelectorAll("[data-voice-input-attachment]");

test("a picture over 5 MB, pasted then dropped, is refused with words saying it was not added", async () => {
  const bridge = fakeBridge(subscribed(freshHome()));
  bridge.answer("inf:converse", { ok: true });
  await openWindow(bridge);
  await expect.poll(() => messageBox()?.disabled).toBe(false);
  const field = messageBox() as HTMLTextAreaElement;
  const picture = await bigPng();
  expect(picture.size).toBeGreaterThan(TURN_IMAGE_MAX_BYTES);

  field.focus();
  document.execCommand("insertText", false, DRAFT);
  await expect.poll(() => field.value).toBe(DRAFT);

  const pasted = new DataTransfer();
  pasted.items.add(picture);
  field.dispatchEvent(
    new ClipboardEvent("paste", { clipboardData: pasted, bubbles: true, cancelable: true }),
  );
  await expect.poll(() => notice()?.textContent ?? "").toContain(SAID);
  expect(chips()).toHaveLength(0);
  expect(field.value).toBe(DRAFT);
  await page
    .elementLocator(notice() as HTMLElement)
    .getByRole("button")
    .click();
  await expect.poll(() => notice()).toBeNull();

  const dropped = new DataTransfer();
  dropped.items.add(picture);
  const shell = document.querySelector("[data-voice-input-shell]") as HTMLElement;
  for (const type of ["dragenter", "dragover", "drop"])
    shell.dispatchEvent(
      new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dropped }),
    );
  await expect.poll(() => notice()?.textContent ?? "").toContain(SAID);
  expect(chips()).toHaveLength(0);
  expect(field.value).toBe(DRAFT);
  expect(bridge.requests("inf:converse")).toHaveLength(0);
});
