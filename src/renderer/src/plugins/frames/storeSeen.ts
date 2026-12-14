import type { StoreEntry } from "@shared/personal/contracts";
import type { PersonalStoreRequest, PersonalStoreResponse } from "@shared/personal/manifest";

/** The frame read the key and found nothing, or deleted it. */
const ABSENT = "absent";

/**
 * A stored value's fingerprint: a 53-bit hash of its JSON (cyrb53), so a
 * kept fingerprint costs a few bytes where a panel's value may be tens of
 * kilobytes, and two different values share one by chance about once in
 * 2^53 comparisons.
 */
function fingerprint(value: unknown): string {
  const text = JSON.stringify(value) ?? "";
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * What one frame document last had of each key of its store slice, so a
 * view's full re-read (docs/view.md, "A gap") tells the frame only of the
 * keys whose values it no longer matches. A key the frame was told changed
 * and has not read since counts as unknown, and is told again.
 */
export class StoreSeen {
  /** Key to the fingerprint the frame last had; undefined while unknown. */
  private readonly seen = new Map<string, string | undefined>();

  /** A request of the frame's own was answered: what it now has. */
  answered(request: PersonalStoreRequest, response: PersonalStoreResponse): void {
    switch (request.op) {
      case "get":
        this.seen.set(
          request.key,
          response.value === undefined ? ABSENT : fingerprint(response.value),
        );
        return;
      case "set":
        this.seen.set(request.key, fingerprint(request.value));
        return;
      case "delete":
        this.seen.set(request.key, ABSENT);
        return;
      case "list":
        for (const entry of response.entries ?? []) {
          this.seen.set(entry.key, fingerprint(entry.value));
        }
        return;
    }
  }

  /** The frame was told the key changed; what it has of it is unknown until it reads. */
  told(key: string): void {
    this.seen.set(key, undefined);
  }

  /** A new document has read nothing yet. */
  forget(): void {
    this.seen.clear();
  }

  /**
   * The keys to tell the frame of, given the whole slice as it is now: each
   * listed key whose value the frame does not have, and each key it knew of
   * that is gone, each once. Each is then counted as told at that value, so
   * a later listing tells it again only when its value moved once more.
   */
  toTell(entries: readonly StoreEntry[]): string[] {
    const keys: string[] = [];
    const listed = new Set<string>();
    for (const entry of entries) {
      listed.add(entry.key);
      const now = fingerprint(entry.value);
      if (this.seen.get(entry.key) === now) continue;
      this.seen.set(entry.key, now);
      keys.push(entry.key);
    }
    for (const [key, seen] of this.seen) {
      if (listed.has(key) || seen === ABSENT) continue;
      this.seen.set(key, ABSENT);
      keys.push(key);
    }
    return keys;
  }
}
