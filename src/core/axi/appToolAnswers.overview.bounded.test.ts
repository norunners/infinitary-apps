import { decode, encode } from "@toon-format/toon";
import { describe, expect, it, vi } from "vitest";
import { renderTaskOverview } from "../pi/taskTools";
import type { TaskQueryRow } from "../tasks/taskQuery";
import { SHELL_WHOLE_MAX_CHARACTERS } from "./appToolAnswers";
import { renderAppToolReply } from "./appToolCommands";

// Every case runs the real typed overview and the real command answer in memory; the 3,240
// cases ran in under 3.3 s on the Mac mini, and the budget is about ten times that for a slower
// runner.
vi.setConfig({ testTimeout: 30_000 });

// Intent: INF-11338, filed from INF-11090's gate rerun - a crewmate served task commands reads in
// its first key read every field the typed `tasks` key read shows whole, goal and outcome
// included, so it spends no request on a field read (the rerun found the command form leaving out
// a 557-character outcome and a 713-character goal the typed read kept). As two rules
// (docs/axi-commands.md):
// 1. the command answer keeps whole every field the typed key read keeps, unless keeping them all
//    would pass the 30,000 characters a crewmate's shell shows whole;
// 2. it never passes that band, and every field it leaves out is named with its exact size.
// Bounded check: goal, outcome, reports and brief each absent, at the typed read's 1,000-character
// edge or one past it; card_words absent, at the edge, one past it or 14,000; the closing
// resolution absent, carrying its offer in the card at 1,000, 1,001 or 14,000, or carrying its
// own offer body at 14,000; plan_parts absent or 14,000.

const EDGE = 1_000;
const PAST_BAND = 14_000;

/** Report prose with none of the characters JSON escapes, so a JSON field's length is exact. */
const PROSE =
  "Verdict: the command gate fails again, so I recommend holding the app change. Layer 2 fails; corrected, commands matched 21 of 120 forks against tools at 12 of 40. The reader calls it model choice (extra task reads), with the command form contributing. ";

function prose(chars: number): string {
  return PROSE.repeat(Math.ceil(chars / PROSE.length) + 1).slice(0, chars);
}

/** A value whose serialized form is exactly `chars` long: `build` puts `pad` characters of prose in one place. */
function sized<T>(chars: number, build: (pad: string) => T): T {
  const base = JSON.stringify(build("")).length;
  const value = build(prose(chars - base));
  expect(JSON.stringify(value).length).toBe(chars);
  return value;
}

type Resolution = NonNullable<TaskQueryRow["resolution"]>;

function resolution(chars: number, offerInCard: boolean): Resolution {
  return sized<Resolution>(chars, (pad) => ({
    action: "hold",
    resolvedAt: 1796515800000,
    answers: offerInCard ? [{ name: "next", values: [pad], changed: true }] : [],
    card: {
      id: "card-2b5db1dc-gate-verdict",
      taskId: "2b5db1dc",
      author: "crewmate",
      priority: 1,
      title: "Command gate verdict",
      meta: "",
      actions: [{ id: "hold", label: "Hold and start the follow-ups", default: true }],
      status: "ready",
      createdAt: 1796510000000,
    },
    offer: {
      basis: "emitted",
      fingerprint: "fp-gate-verdict",
      author: "crewmate",
      title: "Command gate verdict",
      meta: "",
      actions: [{ id: "hold", label: "Hold and start the follow-ups", default: true }],
      ...(offerInCard ? {} : { body: `<p>${pad}</p>` }),
    },
  }));
}

function planParts(chars: number): NonNullable<TaskQueryRow["plan_parts"]> {
  return sized(chars, (pad) =>
    Array.from({ length: 8 }, (_, i) => ({
      id: `part-${i + 1}`,
      title: `Part ${i + 1} of the command gate follow-ups`,
      goal: i === 7 ? pad : prose(1_700),
      kind: "implement" as const,
      needs: [],
    })),
  );
}

type Size = number | undefined;
type Case = {
  goal: Size;
  outcome: Size;
  reports: Size;
  brief: Size;
  cardWords: Size;
  resolution: { chars: number; offerInCard: boolean } | undefined;
  planParts: Size;
};

const SMALL: Size[] = [undefined, EDGE, EDGE + 1];
const CARD_WORDS: Size[] = [...SMALL, PAST_BAND];
const RESOLUTIONS: Case["resolution"][] = [
  undefined,
  { chars: EDGE, offerInCard: true },
  { chars: EDGE + 1, offerInCard: true },
  { chars: PAST_BAND, offerInCard: true },
  { chars: PAST_BAND, offerInCard: false },
];
const PLAN_PARTS: Size[] = [undefined, PAST_BAND];

const CASES: Case[] = SMALL.flatMap((goal) =>
  SMALL.flatMap((outcome) =>
    SMALL.flatMap((reports) =>
      SMALL.flatMap((brief) =>
        CARD_WORDS.flatMap((cardWords) =>
          RESOLUTIONS.flatMap((res) =>
            PLAN_PARTS.map((parts) => ({
              goal,
              outcome,
              reports,
              brief,
              cardWords,
              resolution: res,
              planParts: parts,
            })),
          ),
        ),
      ),
    ),
  ),
);

const CARD_MARKUP = `<p>${prose(2_000)}</p>`;

function row(one: Case): TaskQueryRow {
  return {
    key: "INF-11090",
    task_id: "2b5db1dc",
    kind: "work",
    status: "done",
    title: "Repo rule: rerun command gate after the two command fixes",
    project: "INF",
    priority: 1,
    assignee: "crewmate",
    branch: "inf/rerun-command-gate",
    policies: {
      delivery: { value: "queue-pr", source: "project" },
      autonomy: { value: false, source: "project" },
      rigor: { value: "standard", source: "project", requested: "standard" },
      revision: 0,
    },
    outcome_summary: "The command gate fails again, so the app change is held.",
    updated_at: "2026-12-09T02:10:00.000Z",
    card: CARD_MARKUP,
    ...(one.goal !== undefined ? { goal: prose(one.goal) } : {}),
    ...(one.outcome !== undefined ? { outcome: prose(one.outcome) } : {}),
    ...(one.reports !== undefined
      ? {
          reports: sized(one.reports, (pad) => [{ event_id: 706621, text: pad }]),
        }
      : {}),
    ...(one.brief !== undefined ? { brief: prose(one.brief) } : {}),
    ...(one.cardWords !== undefined ? { card_words: prose(one.cardWords) } : {}),
    ...(one.resolution !== undefined
      ? { resolution: resolution(one.resolution.chars, one.resolution.offerInCard) }
      : {}),
    ...(one.planParts !== undefined ? { plan_parts: planParts(one.planParts) } : {}),
  };
}

/** What `--field` gives back for a field, and so the size an omitted entry names. */
function fieldChars(value: unknown): number {
  return typeof value === "string" ? value.length : JSON.stringify(value).length;
}

/** The typed read's policies as the command answer shows them: each one's value. */
const POLICY_VALUES = { delivery: "queue-pr", autonomy: false, rigor: "standard", revision: 0 };

/**
 * An upper bound on what the command answer adds beside its fields: the omitted list, at most
 * one TOON row of under 80 characters for each of the row's 17 fields here, one help line, and
 * the lead line a parked answer is read back under.
 */
const ANSWER_FRAME = 2_000;

type Omitted = { field: string; as: string; chars: number };

describe("a task key read through the task command", () => {
  it(`keeps every field the typed read keeps unless the answer would pass ${SHELL_WHOLE_MAX_CHARACTERS} characters, and names each field it leaves out with its exact size`, () => {
    let keptAll = 0;
    let leftOutForBand = 0;
    for (const one of CASES) {
      const full = row(one);
      const typedText = renderTaskOverview({ rows: [full], total: 1 });
      const typedRow = JSON.parse(typedText.slice(typedText.indexOf("\n[") + 1))[0] as Record<
        string,
        unknown
      >;
      const output = renderAppToolReply(
        "infinitary-task-axi",
        "tasks",
        { kind: "answer", answer: { text: typedText } },
        [],
        { toolName: "tasks", params: { key: full.key } },
      );
      const answer = decode(output) as Record<string, unknown>;
      const omitted = (answer.omitted ?? []) as Omitted[];
      const named = new Map(omitted.map((entry) => [entry.field, entry]));
      const label = JSON.stringify(one);

      // Rule 2: the shell shows the answer whole, a parked answer's lead line included.
      expect(output.length, label).toBeLessThanOrEqual(SHELL_WHOLE_MAX_CHARACTERS);
      const parked = renderAppToolReply(
        "infinitary-task-axi",
        "infinitary-task-axi",
        { kind: "earlier", command: "tasks", answer: { text: typedText } },
        [],
      );
      expect(parked.length, label).toBeLessThanOrEqual(SHELL_WHOLE_MAX_CHARACTERS);

      // Rule 2: each of the row's fields is in the answer whole or named with its exact size.
      for (const [field, value] of Object.entries(full)) {
        if (named.has(field)) {
          expect(answer[field], `${field} ${label}`).toBeUndefined();
          expect(named.get(field)?.chars, `${field} ${label}`).toBe(fieldChars(value));
        } else {
          expect(answer[field], `${field} ${label}`).toEqual(
            field === "policies" ? POLICY_VALUES : value,
          );
        }
      }
      expect(answer.omitted_count ?? 0, label).toBe(omitted.length);
      if (omitted.length > 0) {
        expect(answer.help, label).toEqual([
          expect.stringContaining(`tasks --key ${full.key} --field <name>`),
        ]);
      }

      // Rule 1: where every field the typed read keeps fits the band, none is left out.
      const typedKept = Object.keys(typedRow);
      const lowerBound = encode({ ...typedRow, policies: POLICY_VALUES }).length;
      if (lowerBound + ANSWER_FRAME <= SHELL_WHOLE_MAX_CHARACTERS) {
        keptAll += 1;
        expect(
          typedKept.filter((field) => named.has(field)),
          label,
        ).toEqual([]);
      }
      if (lowerBound > SHELL_WHOLE_MAX_CHARACTERS) {
        leftOutForBand += 1;
        expect(
          typedKept.some((field) => named.has(field)),
          label,
        ).toBe(true);
      }
    }
    // The bound reaches both sides of the band.
    expect(keptAll).toBeGreaterThan(0);
    expect(leftOutForBand).toBeGreaterThan(0);
  });
});
