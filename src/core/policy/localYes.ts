import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  LOCAL_NOT_NOW_MS,
  LOCAL_YES_ASKS_MAX,
  LOCAL_YES_FILE,
  LOCAL_YES_MS,
  type LocalYesAnswer,
  type LocalYesAsk,
  type LocalYesGrant,
  type LocalYesKind,
  type LocalYesRefusalShape,
  type LocalYesState,
  type LocalYesVersions,
  localYesStateSchema,
} from "@shared/localYes";
import { writePrivate } from "../devices/identity";

/** One order or connection another device makes here, as the gate reads it. */
export type LocalYesOrder = {
  deviceId: string;
  /** The device's name as this computer knows it; its id when it knows none. */
  device: string;
  kind: LocalYesKind;
  /** An update's two versions; every update asks for its own yes. */
  versions?: LocalYesVersions;
};

/** What the gate says of one order: it runs, or it carries this refusal back. */
export type LocalYesVerdict = { allowed: true } | { allowed: false; refusal: LocalYesRefusalShape };

/** Where a new ask is shown, and taken down once answered, by this computer's own process. */
export type LocalYesAsker = {
  show(ask: LocalYesAsk): void;
  withdraw(askId: string): void;
};

/**
 * Raised where the order's words go back to the device that asked: the
 * refusal's words for a person, and its typed shape (`localYesRefusalSchema`)
 * for a side that reads it.
 */
export class LocalYesRefusal extends Error {
  constructor(readonly refusal: LocalYesRefusalShape) {
    super(localYesWords(refusal));
    this.name = "LocalYesRefusal";
  }
}

/**
 * The refusal's English words, which cross to the home as an error's words
 * and are kept beside the task's saved fact; the home's window words that
 * fact from the catalog (`localYesWaitingOn`, `localYesRefusedOn`).
 */
export function localYesWords(refusal: LocalYesRefusalShape): string {
  return refusal.state === "waiting"
    ? // i18n-exempt: the saved English beside the catalog fact `localYesWaitingOn`.
      `Waiting for a yes on ${refusal.computer}.`
    : // i18n-exempt: the saved English beside the catalog fact `localYesRefusedOn`.
      `Not now, said the person at ${refusal.computer}.`;
}

/** The typed refusal carried as is, or as the cause of an error a step wrapped it in. */
export function localYesRefusalOf(caught: unknown): LocalYesRefusal | undefined {
  const seen = new Set<unknown>();
  let at: unknown = caught;
  while (at instanceof Error && !seen.has(at)) {
    if (at instanceof LocalYesRefusal) return at;
    seen.add(at);
    at = at.cause;
  }
  return undefined;
}

export type LocalYesOptions = {
  /** The computer's data folder, where `local-yes.json` is kept. */
  folder: string;
  /** Whether this computer's own administrator policy sets `requireLocalApproval` now. */
  required: () => boolean;
  /** This computer's own name, as the refusal names it to the device that asked. */
  computer: () => string;
  now?: () => number;
  /** How long a yes lasts; the captain's 8 hours unless a test says. */
  yesMs?: number;
};

type NotNow = { deviceId: string; kind: LocalYesKind; until: number };

/**
 * The one owner of a computer's yes (docs/managed-policy.md, "A yes on this
 * computer"), built on every computer by `createLocalYes`: the home's
 * services for windows and phones that would control it, and a computer that
 * runs work's `startHelper` for its home's orders. Its running process alone
 * writes its file, and only the person at this computer answers it: through
 * its window, its notification or `work allow`, each through the door
 * (`LocalYesDoor`), which refuses the crew's programs.
 *
 * A yes names the asking device and lets it drive this computer for
 * `LOCAL_YES_MS`, except an update, which asks every time, naming both
 * versions, and whose yes is spent by that one update.
 */
export class LocalYes {
  private asks: LocalYesAsk[] = [];
  private yeses: LocalYesGrant[] = [];
  /** An update's yes, spent by the one update with these versions from that device. */
  private updateYeses: { deviceId: string; versions: LocalYesVersions }[] = [];
  private notNows: NotNow[] = [];
  private readonly askers = new Set<LocalYesAsker>();
  private readonly listeners = new Set<() => void>();
  private written = "";
  private readonly now: () => number;
  /** Ends the next yes to run out at its end, so a window it let in is cut then, not at its next frame. */
  private ending: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: LocalYesOptions) {
    this.now = options.now ?? Date.now;
    this.yeses = readKept(options.folder);
    this.write();
    this.endNext();
  }

  /** Stops the timer that ends each yes at its end (`endNext`); the yeses stay in the file. */
  stop(): void {
    clearTimeout(this.ending);
    this.ending = undefined;
  }

  required(): boolean {
    return this.options.required();
  }

  /**
   * Whether an order runs now. One that may not raises its ask, once per
   * device and kind (or update versions), with every asker, and refuses as
   * `waiting`; a Not now answered within `LOCAL_NOT_NOW_MS` refuses it as
   * `refused` without asking again.
   */
  gate(order: LocalYesOrder): LocalYesVerdict {
    if (!this.required()) {
      if (this.asks.length > 0) this.clearAsks();
      return { allowed: true };
    }
    const now = this.now();
    this.expire(now);
    if (order.kind === "update") {
      const yes = this.updateYeses.findIndex(
        (each) => each.deviceId === order.deviceId && sameVersions(each.versions, order.versions),
      );
      if (yes >= 0) {
        this.updateYeses.splice(yes, 1);
        return { allowed: true };
      }
    } else if (this.yeses.some((yes) => yes.deviceId === order.deviceId)) {
      return { allowed: true };
    }
    const computer = this.options.computer();
    if (
      this.notNows.some(
        (each) =>
          each.deviceId === order.deviceId &&
          (each.kind === "update") === (order.kind === "update"),
      )
    )
      return { allowed: false, refusal: { kind: "local-yes", state: "refused", computer } };
    if (!this.asks.some((ask) => sameAsk(ask, order))) {
      if (this.asks.length >= LOCAL_YES_ASKS_MAX)
        return { allowed: false, refusal: { kind: "local-yes", state: "refused", computer } };
      const ask: LocalYesAsk = {
        id: randomUUID(),
        deviceId: order.deviceId,
        device: order.device,
        kind: order.kind,
        ...(order.kind === "update" && order.versions ? { versions: order.versions } : {}),
        at: now,
      };
      this.asks.push(ask);
      this.changed();
      for (const asker of this.askers) asker.show(ask);
    }
    return { allowed: false, refusal: { kind: "local-yes", state: "waiting", computer } };
  }

  /** Whether a device holds a yes now, asking nothing: what a connection already admitted reads on each frame. */
  holds(deviceId: string): boolean {
    if (!this.required()) return true;
    this.expire(this.now());
    return this.yeses.some((yes) => yes.deviceId === deviceId);
  }

  /**
   * The person here answered: one ask by its id, or every ask of the device
   * so named. Allow gives that device a yes for `LOCAL_YES_MS` and answers
   * its other asks but an update's; an update's Allow lets that one update
   * run. Not now refuses the asks it answers, and holds for `LOCAL_NOT_NOW_MS`.
   * Answers how many asks it answered.
   */
  answer(target: { ask?: string; device?: string }, answer: LocalYesAnswer): number {
    const now = this.now();
    const answered = this.asks.filter((ask) =>
      target.ask ? ask.id === target.ask : target.device ? ask.device === target.device : false,
    );
    if (answered.length === 0) return 0;
    const gone = new Set(answered.map((ask) => ask.id));
    for (const ask of answered) {
      if (answer === "not-now") {
        this.notNows.push({
          deviceId: ask.deviceId,
          kind: ask.kind,
          until: now + LOCAL_NOT_NOW_MS,
        });
        continue;
      }
      if (ask.kind === "update") {
        if (ask.versions) this.updateYeses.push({ deviceId: ask.deviceId, versions: ask.versions });
        continue;
      }
      this.yeses = this.yeses.filter((yes) => yes.deviceId !== ask.deviceId);
      this.yeses.push({
        deviceId: ask.deviceId,
        device: ask.device,
        at: now,
        until: now + (this.options.yesMs ?? LOCAL_YES_MS),
      });
      // A device's yes covers its other asks but an update.
      for (const other of this.asks)
        if (other.deviceId === ask.deviceId && other.kind !== "update") gone.add(other.id);
      this.notNows = this.notNows.filter((each) => each.deviceId !== ask.deviceId);
    }
    this.asks = this.asks.filter((ask) => !gone.has(ask.id));
    for (const id of gone) for (const asker of this.askers) asker.withdraw(id);
    this.changed();
    return gone.size;
  }

  /** Ends the yeses standing early: the named device's, or every one. Answers how many ended. */
  end(device?: string): number {
    const before = this.yeses.length;
    this.yeses = device ? this.yeses.filter((yes) => yes.device !== device) : [];
    if (!device) this.updateYeses = [];
    const ended = before - this.yeses.length;
    if (ended > 0) this.changed();
    return ended;
  }

  state(): LocalYesState {
    this.expire(this.now());
    return {
      version: 1,
      required: this.required(),
      asks: [...this.asks],
      yeses: this.required() ? [...this.yeses] : [],
    };
  }

  /** Shows each new ask; one already waiting is shown at once. */
  addAsker(asker: LocalYesAsker): () => void {
    this.askers.add(asker);
    for (const ask of this.asks) asker.show(ask);
    return () => this.askers.delete(asker);
  }

  /** Told after each change to the asks or the yeses: a connection then cuts what no yes covers any more. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The policy moved: its asks go when it no longer asks, and the file says so. */
  policyChanged(): void {
    if (!this.required()) this.clearAsks();
    this.changed();
  }

  private clearAsks(): void {
    const ids = this.asks.map((ask) => ask.id);
    this.asks = [];
    for (const id of ids) for (const asker of this.askers) asker.withdraw(id);
    this.changed();
  }

  private expire(now: number): void {
    const before = this.yeses.length;
    this.yeses = this.yeses.filter((yes) => yes.until > now);
    this.notNows = this.notNows.filter((each) => each.until > now);
    if (this.yeses.length !== before) this.changed();
  }

  private endNext(): void {
    clearTimeout(this.ending);
    this.ending = undefined;
    if (this.yeses.length === 0) return;
    const next = Math.min(...this.yeses.map((yes) => yes.until));
    // setTimeout fires at once past 2^31 - 1 ms; a later end waits again from there.
    const wait = Math.min(Math.max(0, next - this.now()), 2 ** 31 - 1);
    this.ending = setTimeout(() => {
      this.ending = undefined;
      this.expire(this.now());
      if (this.ending === undefined) this.endNext();
    }, wait);
    this.ending.unref?.();
  }

  private changed(): void {
    this.write();
    this.endNext();
    for (const listener of [...this.listeners]) listener();
  }

  private write(): void {
    const text = `${JSON.stringify(
      {
        version: 1,
        required: this.required(),
        asks: this.asks,
        yeses: this.yeses,
      } satisfies LocalYesState,
      null,
      2,
    )}\n`;
    if (text === this.written) return;
    try {
      mkdirSync(this.options.folder, { recursive: true, mode: 0o700 });
      writePrivate(join(this.options.folder, LOCAL_YES_FILE), text);
      this.written = text;
    } catch {
      // The yes still holds in this run; the next change writes it again.
    }
  }
}

function sameVersions(a: LocalYesVersions | undefined, b: LocalYesVersions | undefined): boolean {
  return !!a && !!b && a.from === b.from && a.to === b.to;
}

function sameAsk(ask: LocalYesAsk, order: LocalYesOrder): boolean {
  if (ask.deviceId !== order.deviceId) return false;
  if (order.kind === "update")
    return ask.kind === "update" && sameVersions(ask.versions, order.versions);
  return ask.kind !== "update";
}

/** The yeses a run before this one kept; asks are never kept, since their orders went with that run. */
function readKept(folder: string): LocalYesGrant[] {
  try {
    const parsed = localYesStateSchema.safeParse(
      JSON.parse(readFileSync(join(folder, LOCAL_YES_FILE), "utf8")),
    );
    return parsed.success ? parsed.data.yeses : [];
  } catch {
    return [];
  }
}

/** Reads a computer's kept yes file without its running process: what `work status` prints. */
export function readLocalYes(folder: string): LocalYesState | null {
  try {
    const parsed = localYesStateSchema.safeParse(
      JSON.parse(readFileSync(join(folder, LOCAL_YES_FILE), "utf8")),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The one function every computer builds its yes with (docs/helper.md, "A new feature"). */
export function createLocalYes(options: LocalYesOptions): LocalYes {
  return new LocalYes(options);
}
