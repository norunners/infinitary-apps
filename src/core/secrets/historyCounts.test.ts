import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { RootKeys, sha256 } from "./custody";
import {
  COUNTING,
  type CountedEntry,
  type Counting,
  countedHistory,
  FOLD_SIGN_IN_USES_AT,
  WHOLE_SIGN_IN_USES,
} from "./historyCounts";
import { type HistoryItem, type JournalEntry, UseJournal } from "./journal";

// Intent: INF-11679's captain words - adding a decision model "is the consent
// for it to be used already", so its uses ask nothing - and INF-11957's
// captain choice to cap the Use history lines such uses make: each app
// sign-in's newest uses stay whole and older ones are counted by day, with no
// use dropped and nothing a person reads changed by the fold on disk
// (docs/secrets.md, "History" and "Journal and reconciliation").

/** Uses as the app's own services and a crewmate make them, with their real labels and reasons. */
const KINDS = {
  search: {
    program: "Web search",
    secrets: ["exa-search-key"],
    reason: "Infinitary searches the web with Exa for a crewmate, as your Web search list allows.",
    signIn: true,
  },
  decision: {
    program: "Decisions",
    secrets: ["jev-decision-key"],
    reason:
      "Infinitary asks Jev a decision question with your key, as you turned it on in Settings → Intelligence.",
    signIn: true,
  },
  crew: {
    program: "/bin/sh",
    secrets: ["staging-deploy"],
    reason: "Deploy the reviewed staging build",
    signIn: false,
  },
} as const;
type Kind = keyof typeof KINDS;
/** A use that completed, one whose outcome a restart could not tell, and one still running. */
const STATES = ["completed", "unknown", "executing"] as const;
type State = (typeof STATES)[number];
type Use = { request: string; kind: Kind; state: State; at: number };

const HOUR = 3_600_000;
/** Days in UTC, so a check reads the same in every time zone it runs in. */
const utcDay = (at: number) => new Date(at).toISOString().slice(0, 10);

function item(use: Use): HistoryItem {
  const kind = KINDS[use.kind];
  return {
    request: use.request,
    intent: `intent-${use.request}`,
    program: kind.program,
    secrets: [...kind.secrets],
    reason: kind.reason,
    requestedAt: use.at,
    state: use.state,
    ...(kind.signIn ? { signIn: true as const } : {}),
  };
}

/** The journal lines a use writes as it is asked, approved, started and ended. */
function lines(use: Use): JournalEntry[] {
  const kind = KINDS[use.kind];
  const { request } = use;
  return [
    {
      kind: "requested",
      request,
      intent: `intent-${request}`,
      inputDigest: sha256(request),
      digest: sha256(`checked ${request}`),
      secrets: [...kind.secrets],
      program: kind.program,
      reason: kind.reason,
      rule: "ask",
    },
    { kind: "approved", request, method: kind.signIn ? "sign-in" : "local" },
    { kind: "consumed", request },
    ...(use.state === "completed"
      ? [{ kind: "completed", request } as const]
      : use.state === "unknown"
        ? [{ kind: "ended", request, state: "unknown" } as const]
        : []),
  ];
}

type Choice = { kind: Kind; state: State };
const EVERY_USE: Choice[] = (Object.keys(KINDS) as Kind[]).flatMap((kind) =>
  STATES.map((state) => ({ kind, state })),
);

/** Every list of up to `length` uses, each one of `choices`, once. */
function* upTo(length: number, choices: Choice[], prefix: Choice[] = []): Generator<Choice[]> {
  yield prefix;
  if (prefix.length === length) return;
  for (const choice of choices) yield* upTo(length, choices, [...prefix, choice]);
}

async function keys() {
  const opened = await RootKeys.open(disposableCustody(), { initialize: true, hasRecords: false });
  if (typeof opened === "string") throw new Error(opened);
  return opened;
}

describe("counted Use history", () => {
  // Bounded check: every list of up to 5 uses of two app sign-ins and a crew
  // use, each completed, unknown or running, starting at two times of day,
  // with and without an earlier counted line, keeping 2 whole.
  it("keeps each app sign-in's newest settled uses whole and counts the rest by day, adding up to every use", () => {
    const keep = 2;
    const start = Date.UTC(2026, 11, 9, 6);
    const earlier: CountedEntry = {
      kind: "counted",
      ...KINDS.search,
      secrets: [...KINDS.search.secrets],
      day: utcDay(start),
      first: start - 5 * HOUR,
      last: start - HOUR,
      state: "completed",
      states: { completed: 2, denied: 1 },
    };
    const counting: Counting = { keep, at: 1, day: utcDay };
    const failures: string[] = [];
    let cases = 0;
    for (const sequence of upTo(5, EVERY_USE))
      for (const offset of [0, 12 * HOUR])
        for (const counted of [[], [earlier]]) {
          cases += 1;
          const uses = sequence.map(
            ({ kind, state }, index): Use => ({
              request: `use-${index}`,
              kind,
              state,
              at: start + offset + index * 7 * HOUR,
            }),
          );
          const read = countedHistory(uses.map(item), counted, counting);
          const failure = checkCounted(uses, counted, keep, read);
          if (failure && failures.length < 5)
            failures.push(
              `${JSON.stringify({ sequence, offset, counted: counted.length })}: ${failure}`,
            );
        }
    expect(cases).toBe(265_720);
    expect(failures).toEqual([]);
  });

  it(`keeps the newest ${WHOLE_SIGN_IN_USES} searches whole and counts the older ones on one line a day`, async () => {
    const dir = scratchDir("secrets-history-counts-");
    let now = 0;
    const journal = await UseJournal.open(dir, await keys(), () => now);
    // Local times: Use history shows the day in this computer's own time zone.
    const searches = [
      new Date(2026, 11, 9, 9, 0).getTime(),
      new Date(2026, 11, 9, 15, 30).getTime(),
      ...Array.from({ length: 11 }, (_, index) => new Date(2026, 11, 10, 8, index * 5).getTime()),
    ];
    const deploy = new Date(2026, 11, 10, 8, 2).getTime();
    const uses = (
      [
        ...searches.map(
          (at, index): Use => ({
            request: `search-${index}`,
            kind: "search",
            state: index === 1 ? "unknown" : "completed",
            at,
          }),
        ),
        { request: "deploy", kind: "crew", state: "completed", at: deploy },
        { request: "decision", kind: "decision", state: "completed", at: deploy + 1 },
      ] satisfies Use[]
    ).sort((a, b) => a.at - b.at);
    for (const use of uses) {
      now = use.at;
      for (const entry of lines(use)) await journal.append(entry);
    }

    const history = journal.history();
    expect(
      history.map(({ request, requestedAt, state, counted }) => ({
        request: counted ? "counted" : request,
        requestedAt,
        state,
        counted,
      })),
    ).toEqual([
      {
        request: "counted",
        requestedAt: searches[1],
        state: "unknown",
        counted: { uses: 2, first: searches[0], states: { completed: 1, unknown: 1 } },
      },
      {
        request: "counted",
        requestedAt: searches[2],
        state: "completed",
        counted: { uses: 1, first: searches[2], states: { completed: 1 } },
      },
      { request: "deploy", requestedAt: deploy, state: "completed", counted: undefined },
      { request: "decision", requestedAt: deploy + 1, state: "completed", counted: undefined },
      ...searches.slice(3).map((at, index) => ({
        request: `search-${index + 3}`,
        requestedAt: at,
        state: "completed",
        counted: undefined,
      })),
    ]);
    expect(history[0]).toMatchObject({ ...KINDS.search, intent: "" });
    // Nothing waits to be folded yet: the journal still holds every line.
    expect((await readFile(join(dir, "history.jsonl"), "utf8")).trim().split("\n")).toHaveLength(
      uses.length * 4,
    );
  });

  it(`folds the journal on disk once ${FOLD_SIGN_IN_USES_AT} uses wait, changing nothing Use history shows`, async () => {
    const root = await keys();
    const foldedDir = scratchDir("secrets-history-folded-");
    const wholeDir = scratchDir("secrets-history-whole-");
    let now = 0;
    const folded = await UseJournal.open(foldedDir, root, () => now);
    const never = { ...COUNTING, at: Number.POSITIVE_INFINITY };
    const whole = await UseJournal.open(wholeDir, root, () => now, never);
    // Local times, all on one local day, as Use history counts them.
    const first = new Date(2026, 11, 10, 0, 30).getTime();
    const search = (index: number): Use => ({
      request: `search-${index}`,
      kind: "search",
      state: "completed",
      at: first + index * 10 * 60_000,
    });
    const record = async (use: Use, journals: UseJournal[]) => {
      now = use.at;
      for (const entry of lines(use)) for (const journal of journals) await journal.append(entry);
    };
    const journalLines = async () =>
      (await readFile(join(foldedDir, "history.jsonl"), "utf8")).trim().split("\n");

    const waiting = WHOLE_SIGN_IN_USES + FOLD_SIGN_IN_USES_AT - 1;
    for (let index = 0; index < waiting; index += 1) await record(search(index), [folded, whole]);
    expect(await journalLines()).toHaveLength(waiting * 4);

    await record(search(waiting), [folded, whole]);
    // The newest ten keep their four lines each; the hundred counted share one.
    expect(await journalLines()).toHaveLength(WHOLE_SIGN_IN_USES * 4 + 1);
    expect(folded.history()).toEqual(whole.history());
    expect(folded.history()[0]?.counted).toEqual({
      uses: FOLD_SIGN_IN_USES_AT,
      first,
      states: { completed: FOLD_SIGN_IN_USES_AT },
    });

    const reopened = await UseJournal.open(foldedDir, root, () => now);
    expect(reopened.broken).toBe(false);
    expect(reopened.history()).toEqual(whole.history());
    await record(search(waiting + 1), [reopened, whole]);
    const again = await UseJournal.open(foldedDir, root, () => now);
    expect(again.broken).toBe(false);
    expect(again.history()).toEqual(whole.history());
    expect(again.history()[0]?.counted?.uses).toBe(FOLD_SIGN_IN_USES_AT + 1);

    expect(await again.clear()).toBe("cleared");
    expect((await UseJournal.open(foldedDir, root)).history()).toEqual([]);
  });

  // Bounded check: every list of up to 3 uses, each a search completed,
  // unknown or running, or a completed crew use, keeping 1 whole and folding
  // at 1, so a fold adds to a line an earlier fold wrote and an open folds a
  // use it settled. The first check owns the counting across services.
  it("reads the same history from a folded journal as from one never folded, before and after reopening", async () => {
    const root = await keys();
    const start = Date.UTC(2026, 11, 9, 6);
    const failures: string[] = [];
    let cases = 0;
    let foldedSome = 0;
    const choices: Choice[] = [
      ...STATES.map((state): Choice => ({ kind: "search", state })),
      { kind: "crew", state: "completed" },
    ];
    for (const sequence of upTo(3, choices)) {
      cases += 1;
      const uses = sequence.map(
        ({ kind, state }, index): Use => ({
          request: `use-${index}`,
          kind,
          state,
          at: start + index * 9 * HOUR,
        }),
      );
      const outcome = await foldAgainstWhole(root, uses, { keep: 1, at: 1, day: utcDay });
      if (outcome.folded) foldedSome += 1;
      if (outcome.failure && failures.length < 5)
        failures.push(`${JSON.stringify(sequence)}: ${outcome.failure}`);
    }
    expect(cases).toBe(85);
    expect(foldedSome).toBeGreaterThan(0);
    expect(failures).toEqual([]);
  }, 60_000);

  it("leaves the journal whole when a fold cannot be written, and tries again only at the next open", async () => {
    const root = await keys();
    const dir = scratchDir("secrets-history-refused-");
    const counting: Counting = { keep: 1, at: 1, day: utcDay };
    let now = Date.UTC(2026, 11, 10, 6);
    // A folder where the fold writes its new journal makes that write fail.
    await mkdir(join(dir, "history.jsonl.folding"), { recursive: true });
    const journal = await UseJournal.open(dir, root, () => now, counting);
    const searches = [0, 1, 2].map(
      (index): Use => ({ request: `search-${index}`, kind: "search", state: "completed", at: now }),
    );
    for (const use of searches.slice(0, 2)) {
      now += HOUR;
      for (const entry of lines({ ...use, at: now })) await journal.append(entry);
    }
    const journalLines = async () =>
      (await readFile(join(dir, "history.jsonl"), "utf8")).trim().split("\n");
    expect(await journalLines()).toHaveLength(8);
    expect(journal.history().map((use) => use.counted?.uses ?? use.request)).toEqual([
      1,
      "search-1",
    ]);

    await rm(join(dir, "history.jsonl.folding"), { recursive: true });
    now += HOUR;
    for (const entry of lines({ ...(searches[2] as Use), at: now })) await journal.append(entry);
    expect(await journalLines()).toHaveLength(12);
    expect(journal.history().map((use) => use.counted?.uses ?? use.request)).toEqual([
      2,
      "search-2",
    ]);

    const reopened = await UseJournal.open(dir, root, () => now, counting);
    expect(await journalLines()).toHaveLength(5);
    expect(reopened.history()).toEqual(journal.history());
  });

  it("removes a fold's leftover file at open and reads the journal it left whole", async () => {
    const root = await keys();
    const dir = scratchDir("secrets-history-leftover-");
    const journal = await UseJournal.open(dir, root, () => Date.UTC(2026, 11, 10, 6));
    for (const entry of lines({
      request: "search-0",
      kind: "search",
      state: "completed",
      at: 0,
    }))
      await journal.append(entry);
    await writeFile(join(dir, "history.jsonl.folding"), '{"seq":0,"at":1,"entry":{"kind":"coun');

    const reopened = await UseJournal.open(dir, root);
    expect(reopened.broken).toBe(false);
    expect(reopened.history()).toEqual(journal.history());
    expect(await readdir(dir)).not.toContain("history.jsonl.folding");
  });
});

/**
 * Why `read` breaks the counting rule for `uses` and the `counted` lines
 * before them, or undefined. The expected uses are worked out here, newest
 * first, not by the code under check.
 */
function checkCounted(
  uses: Use[],
  counted: CountedEntry[],
  keep: number,
  read: HistoryItem[],
): string | undefined {
  const keptNewer = new Map<string, number>();
  const whole = new Set<string>();
  for (const use of [...uses].reverse()) {
    if (!KINDS[use.kind].signIn || use.state === "executing") {
      whole.add(use.request);
      continue;
    }
    const newer = keptNewer.get(use.kind) ?? 0;
    if (newer < keep) whole.add(use.request);
    keptNewer.set(use.kind, newer + 1);
  }
  const listed = read.filter((one) => !one.counted).map((one) => one.request);
  const expected = uses.filter((use) => whole.has(use.request)).map((use) => use.request);
  if (JSON.stringify(listed) !== JSON.stringify(expected))
    return `whole uses ${JSON.stringify(listed)}, expected ${JSON.stringify(expected)}`;

  const tally = (into: Map<string, number>, program: string, state: string, uses: number) =>
    into.set(`${program} ${state}`, (into.get(`${program} ${state}`) ?? 0) + uses);
  const asked = new Map<string, number>();
  for (const use of uses) tally(asked, KINDS[use.kind].program, use.state, 1);
  for (const line of counted)
    for (const [state, each] of Object.entries(line.states))
      tally(asked, line.program, state, each);
  const shown = new Map<string, number>();
  for (const one of read)
    if (one.counted)
      for (const [state, each] of Object.entries(one.counted.states))
        tally(shown, one.program, state, each);
    else tally(shown, one.program, one.state, 1);
  const sorted = (map: Map<string, number>) => JSON.stringify([...map].sort());
  if (sorted(asked) !== sorted(shown)) return `counts ${sorted(shown)}, expected ${sorted(asked)}`;

  const days = new Map<string, { uses: number; first: number; last: number; state: string }>();
  const add = (
    program: string,
    day: string,
    first: number,
    last: number,
    state: string,
    n: number,
  ) => {
    const key = `${program} ${day}`;
    const line = days.get(key);
    if (!line) days.set(key, { uses: n, first, last, state });
    else {
      line.uses += n;
      line.first = Math.min(line.first, first);
      if (last >= line.last) Object.assign(line, { last, state });
    }
  };
  for (const line of counted)
    add(
      line.program,
      line.day,
      line.first,
      line.last,
      line.state,
      Object.values(line.states).reduce((sum, each) => sum + each, 0),
    );
  for (const use of uses)
    if (!whole.has(use.request))
      add(KINDS[use.kind].program, utcDay(use.at), use.at, use.at, use.state, 1);
  const lines = read
    .filter((one) => one.counted)
    .map((one) => ({
      uses: one.counted?.uses,
      first: one.counted?.first,
      last: one.requestedAt,
      state: one.state,
    }));
  const expectedLines = [...days.values()];
  const byTime = (a: { last: number }, b: { last: number }) => a.last - b.last;
  if (JSON.stringify([...lines].sort(byTime)) !== JSON.stringify(expectedLines.sort(byTime)))
    return `counted lines ${JSON.stringify(lines)}, expected ${JSON.stringify(expectedLines)}`;

  for (let index = 1; index < read.length; index += 1)
    if ((read[index]?.requestedAt ?? 0) < (read[index - 1]?.requestedAt ?? 0))
      return `out of time order at ${index}`;
  return undefined;
}

/**
 * Journals `uses` twice, once folding by `counting` and once never folding,
 * and says where the two read differently, now or after both reopen.
 */
async function foldAgainstWhole(
  root: RootKeys,
  uses: Use[],
  counting: Counting,
): Promise<{ folded: boolean; failure?: string }> {
  const foldedDir = scratchDir("secrets-history-bounded-");
  const wholeDir = scratchDir("secrets-history-bounded-whole-");
  let now = 0;
  const never = { ...counting, at: Number.POSITIVE_INFINITY };
  const folded = await UseJournal.open(foldedDir, root, () => now, counting);
  const whole = await UseJournal.open(wholeDir, root, () => now, never);
  for (const use of uses) {
    now = use.at;
    for (const entry of lines(use)) {
      await folded.append(entry);
      await whole.append(entry);
    }
  }
  const differs = (a: HistoryItem[], b: HistoryItem[]) => JSON.stringify(a) !== JSON.stringify(b);
  const onDisk = async () =>
    (await readFile(join(foldedDir, "history.jsonl"), "utf8").catch(() => "")).includes(
      '"kind":"counted"',
    );
  if (differs(folded.history(), whole.history()))
    return { folded: await onDisk(), failure: "differs as written" };
  now += 24 * HOUR;
  const foldedAgain = await UseJournal.open(foldedDir, root, () => now, counting);
  const wholeAgain = await UseJournal.open(wholeDir, root, () => now, never);
  const failure = foldedAgain.broken
    ? "folded journal failed its check"
    : differs(foldedAgain.history(), wholeAgain.history())
      ? "differs after reopening"
      : undefined;
  return { folded: await onDisk(), ...(failure ? { failure } : {}) };
}
