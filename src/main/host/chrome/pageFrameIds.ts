/**
 * The frames of one Chrome page, by Chrome's frame id: its top frame and
 * every frame under it at any depth, in the page's own process or in one
 * of its own (docs/task-browser.md, "A download"). Chrome names the frame a
 * download came from by this id alone, so a frame missing here leaves its
 * download claimed by no browser, in Chrome's own temporary folder.
 *
 * It hears the frame events of the page's session and of each frame
 * session under it: a frame inside a frame from another site is attached
 * in that frame's own session, never the page's.
 */
export class PageFrameIds {
  private readonly ids: Set<string>;

  constructor(private readonly top: string) {
    this.ids = new Set([top]);
  }

  onEvent(method: string, params: Record<string, unknown>): void {
    if (method === "Page.frameAttached") {
      this.ids.add(String(params.frameId));
    } else if (method === "Page.frameNavigated") {
      const frame = params.frame as { id?: unknown } | undefined;
      if (typeof frame?.id === "string") this.ids.add(frame.id);
    } else if (method === "Page.frameDetached") {
      // A frame Chrome moves into a process of its own is detached here with
      // reason `swap` and runs on, under the same id, in a session of its own.
      if (params.reason === "swap" || params.frameId === this.top) return;
      this.ids.delete(String(params.frameId));
    }
  }

  has(frameId: string): boolean {
    return this.ids.has(frameId);
  }
}
