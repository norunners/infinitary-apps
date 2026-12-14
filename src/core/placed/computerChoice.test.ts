import { describe, expect, it } from "vitest";
import { parseOption } from "../decisions/decisionModel";
import {
  askComputerChoice,
  COMPUTER_QUESTION_VERSION,
  type ComputerChoiceComputer,
  type ComputerChoiceInput,
  type ComputerChoiceModels,
  computerAskKey,
  computerChoiceQuestions,
  computerChoiceState,
  QUESTION_FOR,
  readComputerPick,
  readSignalPick,
  SIGNALS_VERSION,
  signalQuestions,
} from "./computerChoice";

/**
 * INF-1729's computer question: the answers it offers for the computers that
 * can run a task, and what an answer starts or waits on. The captain's two
 * computers, as the Nov 14 audit read them: this MacBook and a Mac mini
 * that runs work.
 */
const macBook: ComputerChoiceComputer = {
  computerId: null,
  name: "Kun's MacBook Pro",
  here: true,
  status: "room",
  roomFor: 3,
  model: "anthropic-claude/claude-opus-5-5",
  continued: false,
};
const macMini: ComputerChoiceComputer = {
  computerId: "875ece86-3e09-4c54-a108-15fafad9b31b",
  name: "Kun’s Mac mini",
  here: false,
  status: "busy",
  model: "anthropic-claude/claude-opus-5-5",
  continued: true,
};

describe("the computer question", () => {
  it("asks where the task belongs among every computer, and what to do only when one cannot start it now", () => {
    const questions = computerChoiceQuestions([macBook, macMini]);
    expect(Object.keys(questions.computer?.criteria ?? {})).toEqual([
      "onmacbook",
      "onmini",
      "usual",
      "unsure",
    ]);
    expect(Object.keys(questions.ifNotNow?.criteria ?? {})).toEqual([
      "anyway",
      "wait",
      "other",
      "usual",
      "unsure",
    ]);
    // A person's own model answers in one word, read as letters: each option survives that read.
    for (const question of Object.values(questions)) {
      const ids = Object.keys(question.criteria);
      expect(question.abstain).toBe("unsure");
      expect(ids.map((id) => parseOption(`${id}.`, ids))).toEqual(ids);
    }
    expect(Object.keys(computerChoiceQuestions([macBook, { ...macMini, status: "room" }]))).toEqual(
      ["computer"],
    );
  });

  it("starts or waits on the computer the task belongs on, as its room and the second answer say", () => {
    const answer = (value: string, outcome: "answered" | "abstained" | "failed" = "answered") => ({
      value,
      outcome,
      version: "cc13-x",
      source: "jev/jev-1.13.0",
    });
    const away = { ...macMini, status: "away" as const };
    const pick = (computers: ComputerChoiceComputer[], where: string, notNow?: string) =>
      readComputerPick(computers, {
        computer: answer(where),
        ...(notNow ? { ifNotNow: answer(notNow) } : {}),
      });
    // Room: the first answer alone starts it.
    expect(pick([macBook, macMini], "onmacbook")).toEqual({
      computerId: null,
      mode: "start",
      source: "jev/jev-1.13.0",
    });
    // Busy: start anyway, wait, or leave another computer to the usual rules.
    expect(pick([macBook, macMini], "onmini", "anyway")).toMatchObject({
      computerId: macMini.computerId,
      mode: "start",
    });
    expect(pick([macBook, macMini], "onmini", "wait")?.mode).toBe("wait");
    expect(pick([macBook, macMini], "onmini", "other")).toBeUndefined();
    expect(pick([macBook, macMini], "onmini")).toBeUndefined();
    // Out of reach: anyway waits, since nothing can start there.
    expect(pick([macBook, away], "onmini", "anyway")).toMatchObject({
      computerId: macMini.computerId,
      mode: "wait",
    });
    expect(pick([macBook, macMini], "usual", "anyway")).toBeUndefined();
    expect(
      readComputerPick([macBook, macMini], { computer: answer("unsure", "abstained") }),
    ).toBeUndefined();
    expect(
      readComputerPick([macBook, macMini], { computer: answer("onmini", "failed") }),
    ).toBeUndefined();
    expect(pick([macBook, macMini], "onelsewhere")).toBeUndefined();
  });

  it("sends each direction whole, leaving out and counting one that does not fit", () => {
    const long = "Run it on the Mac mini. ".repeat(1_200);
    const { facts } = computerChoiceState(
      {
        task: { title: "Fix the footer", goal: "Fix it.", delivers: "change", project: "ledger" },
        directions: ["Code changes run on the Mac mini.", long],
        computers: [macBook, macMini],
      },
      COMPUTER_QUESTION_VERSION,
    );
    expect(facts.standing_directions).toBe("- Code changes run on the Mac mini.");
    expect(facts.directions_left_out).toBe(1);
  });
});

/**
 * INF-10678's signals (cc16): per computer, whether it can run the task and
 * what the directions say about running it there; the app combines those
 * with each computer's room. A third computer here is kept for urgent work,
 * as INF-10679 plans.
 */
describe("the computer signals", () => {
  const reserved: ComputerChoiceComputer = {
    computerId: "mini-0",
    name: "kuns-mac-m6-16gb-0",
    here: false,
    status: "room",
    roomFor: 6,
    continued: false,
  };
  const answer = (value: string, outcome: "answered" | "abstained" | "failed" = "answered") => ({
    value,
    outcome,
    version: "cc16-x",
    source: "anthropic-claude/claude-haiku-5-5",
  });
  /** Answers by question id, each answered unless it is unsure. */
  const answers = (values: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        answer(value, value === "unsure" ? "abstained" : "answered"),
      ]),
    );

  it("asks each computer whether it can run the task and what the directions say about it there", () => {
    const questions = signalQuestions([macBook, macMini, reserved]);
    expect(Object.keys(questions)).toEqual([
      "canmacbook",
      "dirmacbook",
      "canmini",
      "dirmini",
      "cankuns",
      "dirkuns",
    ]);
    expect(Object.keys(questions.canmini?.criteria ?? {})).toEqual(["yes", "no", "unsure"]);
    expect(Object.keys(questions.dirmini?.criteria ?? {})).toEqual([
      "use",
      "avoid",
      "none",
      "unsure",
    ]);
    // A person's own model answers in one word, read as letters: each option survives that read.
    for (const question of Object.values(questions)) {
      const ids = Object.keys(question.criteria);
      expect(question.abstain).toBe("unsure");
      expect(ids.map((id) => parseOption(`${id}.`, ids))).toEqual(ids);
    }
  });

  it("combines the answers with each computer's room", () => {
    const pick = (computers: ComputerChoiceComputer[], values: Record<string, string>) =>
      readSignalPick(computers, answers(values));
    // The direction sends this work to the Mac mini, which is busy, and allows
    // the MacBook only then (none): the MacBook starts it.
    expect(pick([macBook, macMini], { dirmacbook: "none", dirmini: "use" })).toEqual({
      computerId: null,
      mode: "start",
      source: "anthropic-claude/claude-haiku-5-5",
    });
    // Code work kept off the MacBook waits for the busy Mac mini.
    expect(pick([macBook, macMini], { dirmacbook: "avoid", dirmini: "use" })).toMatchObject({
      computerId: macMini.computerId,
      mode: "wait",
    });
    // A use computer with room starts it.
    expect(
      pick([macBook, { ...macMini, status: "room" }], { dirmacbook: "none", dirmini: "use" }),
    ).toMatchObject({ computerId: macMini.computerId, mode: "start" });
    // A computer that cannot run the task is out, whatever the directions say.
    expect(
      pick([macBook, { ...macMini, status: "room" }], { canmini: "no", dirmini: "use" }),
    ).toMatchObject({ computerId: null, mode: "start" });
    // A normal task kept off the reserved computer, every other one busy: it waits, and never takes the reserved room.
    expect(
      pick([{ ...macBook, status: "busy" }, macMini, reserved], {
        dirmacbook: "none",
        dirmini: "use",
        dirkuns: "avoid",
      }),
    ).toMatchObject({ computerId: macMini.computerId, mode: "wait" });
    // Nothing out and nothing answered use: the usual rules choose.
    expect(pick([macBook, macMini], { dirmacbook: "none", dirmini: "none" })).toBeUndefined();
    expect(pick([macBook, macMini], { dirmacbook: "unsure", canmini: "unsure" })).toBeUndefined();
    expect(readSignalPick([macBook, macMini], {})).toBeUndefined();
    // A failed answer counts as no answer.
    expect(
      readSignalPick([macBook, macMini], { dirmacbook: answer("avoid", "failed") }),
    ).toBeUndefined();
    // Every computer answered no: none is left out, so the usual rules choose.
    expect(pick([macBook, macMini], { canmacbook: "no", canmini: "no" })).toBeUndefined();
  });

  it("among the computers it may start on, keeps to the best model, then the work it continues, then the most room", () => {
    const pick = (computers: ComputerChoiceComputer[], values: Record<string, string>) =>
      readSignalPick(computers, answers(values))?.computerId;
    const book = { ...macBook, status: "room" as const, continued: false };
    const mini = { ...macMini, status: "room" as const, continued: false };
    const both = { dirmacbook: "use", dirmini: "use" };
    // The best model wins over more room, among use computers and among the rest.
    expect(
      pick(
        [
          { ...book, bestModel: false, roomFor: 3 },
          { ...mini, bestModel: true, roomFor: 1 },
        ],
        both,
      ),
    ).toBe(macMini.computerId);
    expect(
      pick(
        [
          { ...book, bestModel: false, roomFor: 3 },
          { ...mini, bestModel: true, roomFor: 1 },
          { ...reserved, status: "busy" },
        ],
        { dirmacbook: "none", dirmini: "none", dirkuns: "use" },
      ),
    ).toBe(macMini.computerId);
    // Among computers serving the best model, the one the task continues wins over more room.
    expect(
      pick(
        [
          { ...book, roomFor: 3 },
          { ...mini, roomFor: 1, continued: true },
        ],
        both,
      ),
    ).toBe(macMini.computerId);
    // Then the most room.
    expect(
      pick(
        [
          { ...book, roomFor: 1 },
          { ...mini, roomFor: 3 },
        ],
        both,
      ),
    ).toBe(macMini.computerId);
  });

  /**
   * Formal verification, bounded: every room state and every answer to both
   * signals for three computers (27 x 16^3 = 110,592 cases). Rule: no pick
   * starts a task on a computer out of reach, nor on one answered no or avoid
   * while another computer was answered neither.
   */
  it("never starts a task out of reach, or where an answer kept it off while another computer is left", () => {
    const statuses = ["room", "busy", "away"] as const;
    const cans = ["yes", "no", "unsure", undefined] as const;
    const dirs = ["use", "avoid", "none", "unsure"] as const;
    const ids = ["macbook", "mini", "kuns"];
    const base = [macBook, macMini, reserved];
    let cases = 0;
    for (let s = 0; s < 27; s += 1) {
      const computers = base.map((computer, at) => ({
        ...computer,
        status: statuses[Math.floor(s / 3 ** at) % 3] as (typeof statuses)[number],
      }));
      for (let a = 0; a < 16 ** 3; a += 1) {
        const values: Record<string, string> = {};
        const kept = ids.map((id, at) => {
          const k = Math.floor(a / 16 ** at) % 16;
          const can = cans[k % 4];
          const dir = dirs[Math.floor(k / 4)] as string;
          if (can) values[`can${id}`] = can;
          values[`dir${id}`] = dir;
          return can === "no" || dir === "avoid";
        });
        const pick = readSignalPick(computers, answers(values));
        cases += 1;
        if (pick?.mode !== "start") continue;
        const at = computers.findIndex((computer) => computer.computerId === pick.computerId);
        expect(computers[at]?.status, JSON.stringify({ s, values })).not.toBe("away");
        if (kept.some((each) => !each)) expect(kept[at], JSON.stringify({ s, values })).toBe(false);
      }
    }
    expect(cases).toBe(110_592);
  });

  it("tells the signals the task's priority and no computer's room; the two questions keep their scored facts", () => {
    const input: ComputerChoiceInput = {
      task: {
        title: "Repair held merge batch #885",
        goal: "Repair it.",
        delivers: "change",
        project: "ledger",
        priority: 0,
      },
      directions: [],
      computers: [macBook, macMini],
    };
    const { facts } = computerChoiceState(input, SIGNALS_VERSION);
    expect(facts.task_priority).toBe("urgent (P0)");
    expect(facts.computer_1).toBe(
      "Kun's MacBook Pro (this computer, the one Infinitary's window runs on)",
    );
    const earlier = computerChoiceState(input, COMPUTER_QUESTION_VERSION).facts;
    expect(earlier.task_priority).toBeUndefined();
    expect(earlier.computer_1).toBe(
      "Kun's MacBook Pro (this computer, the one Infinitary's window runs on); has room for about 3 more tasks like this; best model here anthropic-claude/claude-opus-5-5",
    );
  });

  it("asks chat models the signals in one call, and native models the two questions", async () => {
    const asked: { together: boolean; versions: string[] }[] = [];
    const models = (native: boolean): ComputerChoiceModels => ({
      allowsUse: () => true,
      active: () => ({ native }),
      decide: async (caller, _state, questions) => {
        asked.push({
          together: caller.together === true,
          versions: [...new Set(Object.values(questions).map((question) => question.version))],
        });
        return {};
      },
    });
    const input = {
      task: {
        title: "Fix the footer",
        goal: "Fix it.",
        delivers: "change" as const,
        project: "ledger",
      },
      directions: [],
      computers: [macBook, macMini],
    };
    await askComputerChoice(models(false), "t1", input, new AbortController().signal);
    await askComputerChoice(models(true), "t2", input, new AbortController().signal);
    expect(QUESTION_FOR).toEqual({ chat: "cc16", native: "cc13" });
    expect(asked).toEqual([
      { together: true, versions: ["cc16"] },
      { together: false, versions: ["cc13"] },
    ]);
  });

  // The captain's answer on INF-10859's review: keep the model's answers and
  // re-check room on every pass.
  it("reads the signals' answers again against fresh room, by computer, without asking again", async () => {
    let asks = 0;
    const models: ComputerChoiceModels = {
      allowsUse: () => true,
      active: () => ({ native: false }),
      decide: async () => {
        asks += 1;
        return answers({ dirmacbook: "avoid", dirmini: "use" });
      },
    };
    const input = {
      task: {
        title: "Fix the footer",
        goal: "Fix it.",
        delivers: "change" as const,
        project: "ledger",
      },
      directions: [],
      computers: [macBook, macMini],
    };
    const kept = await askComputerChoice(models, "t1", input, new AbortController().signal);
    expect(kept).toMatchObject({ computerId: macMini.computerId, mode: "wait" });
    const freed = { ...macMini, status: "room" as const };
    expect(kept?.reread?.([macBook, freed])).toMatchObject({
      computerId: macMini.computerId,
      mode: "start",
    });
    // A list in another order, with a computer the model was not asked about
    // whose name takes the Mac mini's short name: each answer stays with its
    // own computer.
    expect(
      kept?.reread?.([
        { ...reserved, computerId: "studio", name: "Studio mini" },
        { ...freed, continued: false },
        macBook,
      ]),
    ).toMatchObject({
      computerId: macMini.computerId,
      mode: "start",
    });
    expect(kept?.reread?.([macBook, { ...macMini, status: "away" }])).toMatchObject({
      computerId: macMini.computerId,
      mode: "wait",
    });
    expect(asks).toBe(1);
  });

  it("keys a kept answer by the task's priority and the directions that apply", () => {
    const key = computerAskKey(2, ["Code changes run on the Mac mini."]);
    expect(computerAskKey(2, ["Code changes run on the Mac mini."])).toBe(key);
    expect(computerAskKey(0, ["Code changes run on the Mac mini."])).not.toBe(key);
    expect(
      computerAskKey(2, ["Code changes run on the Mac mini.", "Keep mini-0 for urgent work."]),
    ).not.toBe(key);
  });
});
