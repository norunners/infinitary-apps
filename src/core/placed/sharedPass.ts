/**
 * One reading shared by every caller that asks while it waits to begin
 * (docs/helper.md, "Running tasks’ resource use").
 *
 * A caller that asks while no reading runs begins one at once. A caller that
 * asks while one runs waits for the next, which begins as soon as the running
 * one ends, and every caller that asks before that next one begins shares it.
 * So no caller ever receives a reading that began before it asked: a crew
 * shell's claim must see the shell that started just before it asked, which
 * a reading already under way may have missed.
 *
 * Each caller receives its own copy (`copy`), so no caller changes what
 * another received.
 */
export class SharedPass<T> {
  private running = false;
  private waiting: { promise: Promise<T>; settle: (pass: Promise<T>) => void } | undefined;

  constructor(
    private readonly pass: () => Promise<T>,
    private readonly copy: (result: T) => T,
  ) {}

  read(): Promise<T> {
    return this.shared().then(this.copy);
  }

  private shared(): Promise<T> {
    if (this.waiting) return this.waiting.promise;
    if (!this.running) return this.begin();
    let settle: (pass: Promise<T>) => void = () => {};
    const promise = new Promise<T>((resolve) => {
      settle = resolve;
    });
    this.waiting = { promise, settle };
    return promise;
  }

  private begin(): Promise<T> {
    this.running = true;
    let started: Promise<T>;
    try {
      started = this.pass();
    } catch (error) {
      started = Promise.reject(error);
    }
    // The next reading begins in the same turn the running one ends, so a caller
    // arriving between them cannot begin a third beside it.
    const ended = () => {
      this.running = false;
      const next = this.waiting;
      this.waiting = undefined;
      if (next) next.settle(this.begin());
    };
    started.then(ended, ended);
    return started;
  }
}
