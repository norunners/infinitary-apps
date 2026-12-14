import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { HostBrowserFrame, HostPageEvents } from "@core/host";
import { describe, expect, it } from "vitest";
import {
  AskGrants,
  type ProtocolPage,
  protocolMessage,
  protocolState,
  streamCapture,
} from "./pageProtocol";
import { cropPng } from "./pngCrop";

/**
 * Pictures from the page's picture stream (INF-9921's approved plan,
 * approach stop-flashes: on Linux a picture never brings Chrome's minimized
 * window onto the screen; docs/task-browser.md, "Installed browser
 * engines"). The engine is a stand-in that answers the protocol as Chrome
 * does: its stream sends frames once started, and a frame already on its
 * way still arrives before the stop's answer. Real Chrome on Linux is
 * driven by chromeEngine.integration.test.ts and the task's live proof.
 */

/** A real frame Chrome's stream sent for a 1280x800 page, cut to the sizes each case needs. */
const chromeFrame = readFileSync(
  join(__dirname, "../../../tests/fixtures/chrome-stream-frame/quadrants.png"),
);
const frameOf = (width: number, height: number): Buffer =>
  cropPng(chromeFrame, { x: 0, y: 0, width, height });
/** The start of a JPEG, as the watched stream sends. */
const JPEG = "/9j/4AAQSkZJRgABAQ";

const OWN = { width: 640, height: 400 };
const CONTENT = { width: 640, height: 800 };

function engine(scrollY: number) {
  const calls: string[] = [];
  const watched: HostBrowserFrame[] = [];
  let scroll = scrollY;
  let laidOut = { ...OWN };
  let frame = 0;
  let streaming: string | undefined;
  const events = new Proxy({} as HostPageEvents, { get: () => () => undefined });
  /** The frames a PNG stream sends once started, for the size the page is laid out at. */
  let next: (size: { width: number; height: number }) => string[] = () => [];
  const send = (data: string): void => {
    frame += 1;
    protocolMessage(shared, state, "Page.screencastFrame", {
      data,
      sessionId: frame,
      metadata: { deviceWidth: laidOut.width, deviceHeight: laidOut.height },
    });
  };
  const shared: ProtocolPage = {
    sendTo: async <T>(method: string, params: Record<string, unknown> = {}) => {
      if (method === "Page.screencastFrameAck") return {} as T;
      const expression = String(params.expression ?? "");
      if (method === "Runtime.evaluate" && expression.includes("scrollTo")) {
        scroll = Number(/top: ([\d.]+)/.exec(expression)?.[1]);
        calls.push(`scroll ${scroll}`);
        return {} as T;
      }
      if (method === "Runtime.evaluate") return {} as T;
      if (method === "Page.getLayoutMetrics") {
        return {
          cssContentSize: CONTENT,
          cssVisualViewport: { pageX: 0, pageY: scroll },
        } as T;
      }
      if (method === "Emulation.setDeviceMetricsOverride") {
        laidOut = { width: Number(params.width), height: Number(params.height) };
        calls.push(`size ${laidOut.width}x${laidOut.height}`);
        return {} as T;
      }
      if (method === "Page.startScreencast") {
        calls.push(`stream ${params.format} ${params.maxWidth}x${params.maxHeight}`);
        streaming = String(params.format);
        const frames = streaming === "png" ? next(laidOut) : [JPEG];
        queueMicrotask(() => {
          for (const data of frames) send(data);
        });
        return {} as T;
      }
      if (method === "Page.stopScreencast") {
        // A frame drawn before the stop arrives ahead of its answer.
        if (streaming === "png") send(frameOf(laidOut.width, laidOut.height).toString("base64"));
        if (streaming === "jpeg") send(JPEG);
        if (streaming) calls.push("stop");
        streaming = undefined;
        return {} as T;
      }
      return {} as T;
    },
    events,
    onRefused: () => undefined,
    allow: () => false,
    grants: new AskGrants(async () => undefined),
    alive: () => true,
    url: () => "https://shop.example/",
    clipboard: {
      readText: () => "",
      keep: () => undefined,
      clear: () => undefined,
      empty: () => true,
    },
  };
  const state = protocolState(shared, OWN);
  state.watcher = (seen) => watched.push(seen);
  return {
    state,
    calls,
    watched,
    scroll: () => scroll,
    frames: (make: typeof next) => {
      next = make;
    },
    capture: (options: { fullPage: boolean }) =>
      streamCapture(
        (method, params) => shared.sendTo(method, params),
        state,
        async () => null,
        options,
        new AbortController().signal,
      ),
  };
}

describe("a picture from the page's picture stream", () => {
  it("is the first PNG frame at the page's size, and the watcher gets only its own JPEG frames", async () => {
    const page = engine(0);
    const picture = frameOf(OWN.width, OWN.height);
    page.frames(() => [JPEG, frameOf(320, 200).toString("base64"), picture.toString("base64")]);
    const taken = await page.capture({ fullPage: false });
    expect(taken?.png.equals(picture)).toBe(true);
    expect(taken).toMatchObject(OWN);
    // The watcher's stream starts again, as JPEG at the page's own size.
    expect(page.calls.at(-1)).toBe("stream jpeg 640x400");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(page.watched.every((frame) => frame.data === JPEG)).toBe(true);
    expect(page.watched.length).toBeGreaterThan(0);
  });

  it("of a whole scrolled page starts at its top, and the page gets its own size and scroll back", async () => {
    const page = engine(300);
    const whole = frameOf(CONTENT.width, CONTENT.height);
    page.frames(() => [
      frameOf(OWN.width, OWN.height).toString("base64"),
      whole.toString("base64"),
    ]);
    const taken = await page.capture({ fullPage: true });
    expect(taken?.png.equals(whole)).toBe(true);
    // Scrolled to the top before the page takes the picture's size, so no
    // frame at that size can show the page mid-scroll.
    expect(page.calls).toEqual([
      "scroll 0",
      "size 640x800",
      "stream png 640x800",
      "stop",
      "size 640x400",
      "scroll 300",
      "stream jpeg 640x400",
    ]);
    expect(page.state.size).toEqual(OWN);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(page.watched.map((frame) => [frame.data, frame.width, frame.height])).toEqual([
      [JPEG, 640, 400],
    ]);
  });

  it("keeps a size the core asked for while a whole page was pictured", async () => {
    const page = engine(0);
    const resized = { width: 800, height: 500 };
    page.frames((size) => {
      if (size.height !== CONTENT.height) return [];
      page.state.size = resized;
      return [frameOf(CONTENT.width, CONTENT.height).toString("base64")];
    });
    await page.capture({ fullPage: true });
    expect(page.state.size).toEqual(resized);
    expect(page.calls).toContain("size 800x500");
  });
});
