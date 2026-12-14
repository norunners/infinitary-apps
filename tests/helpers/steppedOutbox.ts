import * as fs from "node:fs";
import {
  type OutboxNews,
  type OutboxTransportFactory,
  outboxWriterCore,
} from "../../src/core/helper/outboxWriter";

/**
 * The outbox's writer as its thread runs it (`outboxWriterCore`, the same
 * source the thread evaluates), on the test's own thread and one step at a
 * time: `write` runs one file's waiting writes on the real file system, and
 * `hear` hands the main thread the writer's next word, so a test chooses
 * where each lands among the main thread's own steps.
 */
export function steppedOutbox(io: typeof fs = fs) {
  const news: OutboxNews[] = [];
  let heard: ((news: OutboxNews) => void) | undefined;
  const core = outboxWriterCore(
    io,
    (word) => news.push(word),
    () => 0,
    0,
  );
  const hearAll = () => {
    for (let word = news.shift(); word; word = news.shift()) heard?.(word);
  };
  const factory: OutboxTransportFactory = (listener) => {
    heard = listener;
    return {
      send: (order) => core.receive(order),
      // As the thread's close: every waiting write tried once, every word heard.
      close: async () => {
        core.drain();
        hearAll();
      },
    };
  };
  return {
    factory,
    /** Whether a file has writes waiting. */
    waiting: () => core.wait() >= 0,
    write: () => core.next(),
    /** Words the writer said that the main thread has not heard yet. */
    unheard: () => news.length,
    hear: () => {
      const word = news.shift();
      if (word) heard?.(word);
    },
    hearAll,
  };
}
