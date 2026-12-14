import type { PcmClip, PcmRequest } from "./pcm.worker";

type Waiting = { resolve: (clip: PcmClip) => void; reject: (error: Error) => void };

/** Owns PCM off the window thread; a cut or release sends one constant-size message, not a clip-sized buffer list. */
export class ClipPreparer {
  private readonly worker = new Worker(new URL("./pcm.worker.ts", import.meta.url), {
    type: "module",
  });
  private startupError: Error | null = null;
  /** The worker answers cuts and the release in the order they were sent. */
  private readonly waiting: Waiting[] = [];
  private closed = false;

  constructor(sampleRate: number, maxPreRoll: number) {
    this.worker.onerror = (event) => {
      const error = new Error(event.message || "The recording could not be prepared.");
      if (this.waiting.length === 0) this.startupError = error;
      else this.fail(error);
    };
    this.worker.onmessage = (event: MessageEvent<PcmClip>) => {
      this.waiting.shift()?.resolve(event.data);
      if (this.closed && this.waiting.length === 0) this.worker.terminate();
    };
    this.send({ type: "init", sampleRate, maxPreRoll });
  }

  private send(message: PcmRequest, transfer: Transferable[] = []): void {
    this.worker.postMessage(message, transfer);
  }

  push(frame: Float32Array): void {
    this.send({ type: "frame", frame }, [frame.buffer]);
  }

  begin(): void {
    this.send({ type: "begin" });
  }

  /** Ends the worker; a cut or release still unanswered is refused, never left pending. */
  close(): void {
    this.closed = true;
    this.worker.terminate();
    const waiting = this.waiting.splice(0);
    for (const one of waiting) one.reject(new Error("The recording was closed."));
  }

  /** The piece captured since the last cut; capture goes on. */
  cut(): Promise<PcmClip> {
    return this.ask({ type: "cut" });
  }

  /** The rest of the recording; the worker ends once every piece asked for is answered. */
  prepare(): Promise<PcmClip> {
    const last = this.ask({ type: "end" });
    this.closed = true;
    return last;
  }

  private ask(message: PcmRequest): Promise<PcmClip> {
    if (this.startupError) {
      const error = this.startupError;
      this.close();
      return Promise.reject(error);
    }
    return new Promise((resolve, reject) => {
      this.waiting.push({ resolve, reject });
      try {
        this.send(message);
      } catch (error) {
        this.fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private fail(error: Error): void {
    const waiting = this.waiting.splice(0);
    this.close();
    for (const one of waiting) one.reject(error);
  }
}
