import { cardFileSchema } from "@shared/cardFiles";
import { type CardNote, noteText } from "@shared/cardNotes";
import { cardNavigationParts } from "@shared/cardParts";
import {
  type CardAnswer,
  cardAnswerSchema,
  cardMessageSchema,
  cardSchema,
  cardThreadSchema,
  pastCardSchema,
} from "@shared/cards";
import { CHOICE_ATTACHMENTS } from "@shared/choiceCarried";
import { OWN_SPELLING } from "@shared/codeNames";
import { THROUGH_THE_COMMAND } from "@shared/through";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ANNOTATION_BODY,
  ANNOTATION_COMMENT,
  ANNOTATION_DRAWING,
  ANNOTATION_DRAWING_CAPTION,
  ANNOTATION_WORDS,
} from "../../../tests/fixtures/cardAnnotations";
import {
  cardPushFor,
  legacyCardSnapshot,
  pastCardFor,
  SENT_FILES,
  SENT_PICTURES,
  threadLinesFor,
  withoutFileKinds,
} from "./cardCompatibility";

/** Intent: the approved desktop annotation must not break strict older desktop readers or leave phone replies blank. */
function thread() {
  const part = cardNavigationParts(ANNOTATION_BODY)[0];
  if (!part) throw new Error("missing example part");
  const note: CardNote = {
    start: part.start,
    key: part.key,
    kind: "paragraph",
    excerpt: "A change the queue sent back showed as a plain failed check.",
    comment: ANNOTATION_COMMENT,
    line: 1,
  };
  return cardThreadSchema.parse({
    cardId: "annotation-card",
    messages: [
      {
        id: 1,
        cardId: "annotation-card",
        who: "captain",
        text: ANNOTATION_WORDS,
        at: 1,
        notes: [note],
      },
    ],
  });
}
describe("annotation compatibility", () => {
  it("keeps current desktop notes structured and gives other readers plain Pointed at lines", () => {
    const value = thread(),
      message = value.messages[0];
    if (!message) throw new Error("missing reply");
    expect(threadLinesFor(value, { sharing: true, annotations: true })).toEqual(value);
    const old = threadLinesFor(value, { sharing: false, annotations: false }) as typeof value;
    const decoded = cardMessageSchema
      .omit({ notes: true, contributor: true, answersMessage: true, clarification: true })
      .parse(old.messages[0]);
    expect(decoded.text).toBe([message.text, ...(message.notes ?? []).map(noteText)].join("\n"));
    expect(decoded).not.toHaveProperty("notes");
  });
  it("adapts nested past-card messages and message arrays through the same owner", () => {
    const value = thread();
    const result = threadLinesFor({ cards: [value] }, { sharing: true, annotations: false }) as {
      cards: (typeof value)[];
    };
    expect(result.cards[0]?.messages[0]?.notes).toBeUndefined();
    expect(result.cards[0]?.messages[0]?.text).toContain(ANNOTATION_COMMENT);
    expect(threadLinesFor([value], { sharing: true, annotations: false })).toEqual(result.cards);
  });
  it("keeps the command's mark only for a view that lists the change (INF-3898 piece 2)", () => {
    const value = thread(),
      message = value.messages[0];
    if (!message) throw new Error("missing reply");
    const marked = { ...value, messages: [{ ...message, through: THROUGH_THE_COMMAND }] };
    const reads = { sharing: true, annotations: true };
    const current = threadLinesFor(marked, { ...reads, through: true }) as typeof marked;
    expect(current.messages[0]?.through).toBe(THROUGH_THE_COMMAND);
    const older = threadLinesFor(marked, { ...reads, through: false }) as typeof marked;
    expect(cardMessageSchema.omit({ through: true }).parse(older.messages[0])).not.toHaveProperty(
      "through",
    );
  });
  it("leaves a skip's mark out of answers for a view that does not list it (INF-4425)", () => {
    const value = thread(),
      message = value.messages[0];
    if (!message) throw new Error("missing reply");
    const skipped: CardAnswer = {
      name: "width",
      values: ["wide"],
      labels: ["Wide"],
      changed: false,
      skipped: true,
    };
    const past = { ...value, answers: [skipped], messages: [{ ...message, answers: [skipped] }] };
    const reads = { sharing: true, annotations: true, through: true };
    expect(threadLinesFor({ cards: [past] }, { ...reads, skipped: true })).toEqual({
      cards: [past],
    });
    const older = threadLinesFor({ cards: [past] }, { ...reads, skipped: false }) as {
      cards: (typeof past)[];
    };
    // An older desktop's strict decoder reads each answer, the Default kept.
    const strict = cardAnswerSchema.omit({ skipped: true });
    const { skipped: _mark, ...unmarked } = skipped;
    const card = older.cards[0];
    expect(card?.answers?.map((answer) => strict.parse(answer))).toEqual([unmarked]);
    expect(card?.messages[0]?.answers?.map((answer) => strict.parse(answer))).toEqual([unmarked]);
  });
  /** Intent: the accepted Point at plan - "A view without it reads the readable Pointed at line." */
  it("folds a note's place into the line's words for a view that draws notes and reads no place", () => {
    const value = thread(),
      message = value.messages[0],
      plain = message?.notes?.[0];
    const drawing = cardNavigationParts(`${ANNOTATION_BODY}\n${ANNOTATION_DRAWING}`).at(-1);
    if (!message || !plain || !drawing) throw new Error("missing reply or drawing");
    const marked: CardNote = {
      start: drawing.start,
      key: drawing.key,
      kind: "drawing",
      excerpt: ANNOTATION_DRAWING_CAPTION,
      comment: "Say which card",
      line: 4,
      place: { width: 750, height: 120, box: { x: 450, y: 25, width: 280, height: 70 } },
    };
    const placed = { ...value, messages: [{ ...message, notes: [plain, marked] }] };
    const reads = { sharing: true, annotations: true, through: true, skipped: true };
    expect(threadLinesFor(placed, { ...reads, places: true })).toEqual(placed);
    const older = threadLinesFor(placed, { ...reads, places: false }) as typeof placed;
    // The note on words stays a note; the mark reads as a line, numbered as the reply numbers it.
    expect(older.messages[0]?.notes).toEqual([plain]);
    expect(older.messages[0]?.text).toBe(
      `${ANNOTATION_WORDS}\nPointed at drawing: “${ANNOTATION_DRAWING_CAPTION}” (mark 1, box 450,25 280×70 in the 750×120 picture)\nSay which card`,
    );
    // A view that draws no notes at all reads every one as a line, the mark with its place.
    const oldest = threadLinesFor(placed, { sharing: true, annotations: false }) as typeof placed;
    expect(oldest.messages[0]?.notes).toBeUndefined();
    expect(oldest.messages[0]?.text).toContain(
      "(mark 1, box 450,25 280×70 in the 750×120 picture)",
    );
  });
});

// INF-5531 piece 1 (`card-live-reads.md`): an older desktop view reads a card
// strictly, so it is sent the card without the reads its crewmate declared,
// and draws it without live data; a view that lists the change keeps them.
describe("live reads compatibility", () => {
  const card = cardSchema.parse({
    id: "card-t1-allowance",
    taskId: "t1",
    author: "crewmate",
    priority: 30,
    title: "Allowance this week",
    meta: "now",
    body: "<p>Reading the meter.</p>",
    actions: [],
    status: "ready",
    createdAt: 1,
    reads: ["quota.snapshot"],
    sql: ["v_usage_v1"],
  });
  const reads = {
    updates: true,
    ended: true,
    annotations: true,
    files: true,
    fileOrigins: true,
    through: true,
    skipped: true,
    places: true,
    answeredByCrewmate: true,
    sent: true,
    planSteps: true,
  };

  it("leaves a card's reads and views out of a snapshot for a view without the change", () => {
    const older = legacyCardSnapshot([card], { ...reads, liveReads: false }) as unknown[];
    const { reads: _reads, sql: _sql, ...rest } = card;
    expect(cardSchema.omit({ reads: true, sql: true }).parse(older[0])).toEqual(rest);
    expect(legacyCardSnapshot([card], { ...reads, liveReads: true })).toEqual([card]);
  });

  it("does the same to a pushed card list", () => {
    const entry = {
      seq: 1,
      channel: "inf:cards",
      frame: JSON.stringify({ t: "push", seq: 1, channel: "inf:cards", payload: [card] }),
    };
    const sent = (liveReads: boolean) =>
      JSON.parse(cardPushFor(entry, OWN_SPELLING, { ...reads, liveReads })).payload;
    expect(sent(false)[0]).not.toHaveProperty("reads");
    expect(sent(false)[0]).not.toHaveProperty("sql");
    expect(sent(true)).toEqual([card]);
  });
});

// INF-6265 piece 1 (`card-answered-by-crewmate.md`): an older desktop view
// reads who answers a card as a closed set, so it is sent the app's own card
// for a crewmate's ask without that answerer, and draws it with no reply row.
describe("crewmate answerer compatibility", () => {
  const card = cardSchema.parse({
    id: "secret-ask-t1-0",
    taskId: "t1",
    author: "host",
    priority: 10,
    title: "Keep a secret for Tidy the docs",
    meta: "Tidy the docs",
    body: "<p>The crew asked to keep a secret.</p>",
    actions: [
      {
        id: "keep",
        label: "Save secret",
        default: true,
        effect: {
          kind: "host",
          op: "secrets-keep",
          arg: JSON.stringify({ fields: [{ id: "s1", name: "Stripe test key", place: "Test" }] }),
        },
      },
    ],
    status: "ready",
    createdAt: 1,
    answeredBy: "crewmate",
  });
  const reads = {
    updates: true,
    ended: true,
    annotations: true,
    files: true,
    fileOrigins: true,
    through: true,
    skipped: true,
    places: true,
    liveReads: true,
    sent: true,
    planSteps: true,
  };
  const olderCardSchema = cardSchema.extend({ answeredBy: z.literal("firstmate").optional() });

  it("leaves a crewmate answerer out of a snapshot for a view without the change", () => {
    const older = legacyCardSnapshot([card], { ...reads, answeredByCrewmate: false }) as unknown[];
    const { answeredBy: _answeredBy, ...rest } = card;
    expect(olderCardSchema.parse(older[0])).toEqual(rest);
    expect(legacyCardSnapshot([card], { ...reads, answeredByCrewmate: true })).toEqual([card]);
  });

  it("keeps the first mate as answerer for that view", () => {
    const stall = {
      ...card,
      id: "card-stall-t1",
      title: "Tidy the docs has stopped",
      actions: [{ id: "restart", label: "Start it again", default: true }],
      answeredBy: "firstmate" as const,
    };
    expect(legacyCardSnapshot([stall], { ...reads, answeredByCrewmate: false })).toEqual([stall]);
  });

  it("leaves the first mate out as answerer of its own secret ask for that view", () => {
    const own = { ...card, id: "secret-ask-firstmate-0", answeredBy: "firstmate" as const };
    const older = legacyCardSnapshot([own], { ...reads, answeredByCrewmate: false }) as unknown[];
    expect(older[0]).not.toHaveProperty("answeredBy");
    expect(legacyCardSnapshot([own], { ...reads, answeredByCrewmate: true })).toEqual([own]);
  });

  it("does the same to a pushed card list", () => {
    const entry = {
      seq: 1,
      channel: "inf:cards",
      frame: JSON.stringify({ t: "push", seq: 1, channel: "inf:cards", payload: [card] }),
    };
    const sent = (answeredByCrewmate: boolean) =>
      JSON.parse(cardPushFor(entry, OWN_SPELLING, { ...reads, answeredByCrewmate })).payload;
    expect(sent(false)[0]).not.toHaveProperty("answeredBy");
    expect(sent(true)).toEqual([card]);
  });

  // Issue #618 / card-asked-replied.md: an older desktop view decodes CardAsked
  // strictly, so it gets plain asked without kind/card/cardId for replied, and
  // chose without cardId.
  it("strips cardId and downgrades replied asked lines for views without card-asked-replied", () => {
    const repliedCard = cardSchema.parse({
      id: "card-replied-origin",
      author: "crewmate",
      priority: 10,
      title: "Updated the draft",
      meta: "crewmate",
      body: "<p>Done.</p>",
      actions: [],
      status: "ready",
      createdAt: 1,
      asked: {
        at: 2_000,
        text: "update this",
        kind: "replied",
        card: "Release notes draft is ready",
        cardId: "card-draft",
      },
    });
    const choseCard = cardSchema.parse({
      id: "card-chose-origin",
      author: "crewmate",
      priority: 10,
      title: "Published the draft",
      meta: "crewmate",
      body: "<p>Done.</p>",
      actions: [],
      status: "ready",
      createdAt: 1,
      asked: {
        at: 2_000,
        text: "",
        kind: "chose",
        choice: "Publish",
        card: "Release notes draft is ready",
        cardId: "card-draft",
      },
    });
    const fullReads = {
      ...reads,
      answeredByCrewmate: true,
      fseventsd: true,
      fseventsdAutomatic: true,
      askedReplied: true,
    };
    const olderAskedSchema = z.strictObject({
      at: z.number(),
      text: z.string(),
      kind: z.enum(["asked", "said", "chose", "automation", "from"]).optional(),
      choice: z.string().optional(),
      card: z.string().optional(),
      key: z.string().optional(),
      through: z.number().int().positive().optional(),
    });
    const olderCardWithAskedSchema = cardSchema.extend({ asked: olderAskedSchema.optional() });
    const legacy = legacyCardSnapshot([repliedCard, choseCard], {
      ...fullReads,
      askedReplied: false,
    }) as { asked: Record<string, unknown> }[];
    expect(olderCardWithAskedSchema.parse(legacy[0]).asked).toEqual({
      at: 2_000,
      text: "update this",
    });
    expect(olderCardWithAskedSchema.parse(legacy[1]).asked).toEqual({
      at: 2_000,
      text: "",
      kind: "chose",
      choice: "Publish",
      card: "Release notes draft is ready",
    });
    expect(legacyCardSnapshot([repliedCard, choseCard], fullReads)).toEqual([
      repliedCard,
      choseCard,
    ]);

    const entry = {
      seq: 1,
      channel: "inf:cards",
      frame: JSON.stringify({
        t: "push",
        seq: 1,
        channel: "inf:cards",
        payload: [repliedCard, choseCard],
      }),
    };
    const pushedLegacy = JSON.parse(
      cardPushFor(entry, OWN_SPELLING, { ...fullReads, askedReplied: false }),
    ).payload as unknown[];
    expect(olderCardWithAskedSchema.parse(pushedLegacy[0]).asked).toEqual({
      at: 2_000,
      text: "update this",
    });
    expect(olderCardWithAskedSchema.parse(pushedLegacy[1]).asked).toEqual({
      at: 2_000,
      text: "",
      kind: "chose",
      choice: "Publish",
      card: "Release notes draft is ready",
    });
    const pushedCurrent = JSON.parse(cardPushFor(entry, OWN_SPELLING, fullReads)).payload;
    expect(pushedCurrent).toEqual([repliedCard, choseCard]);
  });
});

/**
 * INF-5608's plan, item 11: a past card names what its closing choice carried, and a reader
 * whose hello does not list `choice-attachments` reads past cards strictly, so it gets the
 * card without that field.
 */
describe("what a past card's closing choice carried", () => {
  const past = pastCardSchema.parse({
    id: "layout-card",
    author: "crewmate",
    title: "Which layout should the settings page use",
    meta: "crewmate",
    body: "<p>Keep the current layout, or move to two columns.</p>",
    actions: [{ id: "two", label: "Two columns", default: true }],
    ending: { how: "chose", at: 1, actionId: "two", label: "Two columns", by: "captain" },
    answers: [],
    carried: {
      notes: [
        {
          start: 0,
          key: "p:0",
          kind: "paragraph",
          excerpt: "Keep the current layout",
          comment: "Use the wider column here",
          line: 1,
        },
      ],
      pictures: ["screen.png"],
    },
    messages: [],
  });

  it("reaches a reader that lists the change whole", () => {
    expect(pastCardFor("inf:cards:past", past, [CHOICE_ATTACHMENTS])).toEqual(past);
  });

  it("leaves the carried items out for an older reader, on each reply that holds a past card", () => {
    const { carried: _carried, ...older } = past;
    for (const channel of ["inf:cards:show", "inf:cards:past", "inf:cards:show-past"]) {
      expect(pastCardFor(channel, past, [])).toEqual(older);
    }
    expect(pastCardFor("inf:cards:past", null, undefined)).toBeNull();
  });
});

/**
 * INF-7602: a past card carries its task's key so a joined window never reads the task's whole
 * detail for its PAST strip; a reader whose hello does not list `past-card-task-key` reads past
 * cards strictly, so it gets the card without that field.
 */
describe("a past card's task key", () => {
  const past = pastCardSchema.parse({
    id: "layout-card",
    taskId: "t1",
    taskKey: "SCR-7833",
    author: "crewmate",
    title: "Which layout should the settings page use",
    meta: "crewmate",
    body: "<p>Keep the current layout, or move to two columns.</p>",
    actions: [{ id: "two", label: "Two columns", default: true }],
    ending: { how: "chose", at: 1, actionId: "two", label: "Two columns", by: "captain" },
    answers: [],
    messages: [],
  });

  it("reaches a reader that lists the change", () => {
    expect(pastCardFor("inf:cards:past", past, ["past-card-task-key"])).toEqual(past);
  });

  it("leaves the key out for an older reader, on each reply that holds a past card", () => {
    const { taskKey: _taskKey, ...older } = past;
    for (const channel of ["inf:cards:show", "inf:cards:past", "inf:cards:show-past"]) {
      expect(pastCardFor(channel, past, [CHOICE_ATTACHMENTS])).toEqual(older);
    }
  });
});

/**
 * INF-9315 part 1 (`past-card-files.md`): a past card carries its latest version's files for the
 * captain; an older desktop reads past cards strictly, so it gets the card without `files` when
 * its hello does not list `past-card-files`.
 */
describe("a past card's files", () => {
  const past = pastCardSchema.parse({
    id: "letter-card",
    taskId: "t1",
    author: "crewmate",
    title: "The letter to the landlord is ready",
    meta: "crewmate",
    body: "<p>Save the letter, then send it from your own mail.</p>",
    actions: [],
    files: [
      {
        id: "t1-0123456789abcdef0123456789abcdef",
        name: "landlord-letter.txt",
        bytes: 184,
        sha256: "a".repeat(64),
        path: "/cards/t1-0123456789abcdef0123456789abcdef.file",
      },
    ],
    ending: { how: "chose", at: 1, label: "Got it", by: "captain" },
    answers: [],
    messages: [],
  });

  it("reaches a reader that lists the change", () => {
    expect(pastCardFor("inf:cards:past", past, ["past-card-files"])).toEqual(past);
  });

  it("leaves files out for an older reader, on each reply that holds a past card", () => {
    const { files: _files, ...older } = past;
    for (const channel of ["inf:cards:show", "inf:cards:past", "inf:cards:show-past"]) {
      expect(pastCardFor(channel, past, [CHOICE_ATTACHMENTS, "past-card-task-key"])).toEqual(older);
    }
  });
});

// INF-7521's approved plan, part 1 (`sent-pictures.md`): a captain's line and
// a past card's choice carry the pictures they sent, which an older desktop's
// strict decoder cannot read, so a view that does not list the change gets
// both without them; one that lists it keeps them.
describe("sent pictures compatibility", () => {
  const sent = {
    owner: { kind: "card-message" as const, id: 1 },
    pictures: [{ id: "a1", name: "IMG_2041.png", mimeType: "image/png" as const, bytes: 68 }],
  };
  const value = thread();
  const message = value.messages[0];
  if (!message) throw new Error("missing reply");
  const withPicture = cardThreadSchema.parse({ ...value, messages: [{ ...message, sent }] });
  const strictLine = cardMessageSchema.omit({ sent: true });
  const reads = {
    updates: true,
    ended: true,
    annotations: true,
    files: true,
    fileOrigins: true,
    through: true,
    skipped: true,
    places: true,
    liveReads: true,
    answeredByCrewmate: true,
    planSteps: true,
  };

  it("leaves a line's pictures out of a thread answer for a view without the change", () => {
    const lineReads = {
      sharing: true,
      annotations: true,
      through: true,
      skipped: true,
      places: true,
    };
    const older = threadLinesFor(withPicture, { ...lineReads, sent: false }) as typeof withPicture;
    expect(strictLine.parse(older.messages[0])).not.toHaveProperty("sent");
    expect(older.messages[0]?.text).toBe(message.text);
    expect(threadLinesFor(withPicture, { ...lineReads, sent: true })).toEqual(withPicture);
  });

  it("does the same to a pushed thread, the answer to a reply included", () => {
    for (const channel of ["inf:cards:thread", "inf:cards:reply"]) {
      const entry = {
        seq: 1,
        channel,
        frame: JSON.stringify({ t: "push", seq: 1, channel, payload: withPicture }),
      };
      const pushed = (sent: boolean) =>
        JSON.parse(cardPushFor(entry, OWN_SPELLING, { ...reads, sent })).payload;
      expect(strictLine.parse(pushed(false).messages[0])).not.toHaveProperty("sent");
      expect(pushed(true)).toEqual(withPicture);
    }
  });

  it("leaves a past card's carried pictures' record out for a view that lists only choice-attachments", () => {
    const past = pastCardSchema.parse({
      id: "annotation-card",
      author: "crewmate",
      title: "Which layout",
      meta: "now",
      body: "<p>Pick one.</p>",
      actions: [],
      ending: { how: "chose", at: 2, actionId: "two", label: "Two columns", by: "captain" },
      answers: [],
      carried: {
        pictures: ["IMG_2041.png"],
        sent: { ...sent, owner: { kind: "choice", id: 4 } },
      },
      messages: [],
    });
    const olderPast = pastCardSchema.extend({
      carried: pastCardSchema.shape.carried.unwrap().omit({ sent: true }).optional(),
    });
    const older = pastCardFor("inf:cards:past", past, [CHOICE_ATTACHMENTS]);
    expect(olderPast.parse(older)).toEqual({ ...past, carried: { pictures: ["IMG_2041.png"] } });
    expect(pastCardFor("inf:cards:past", past, [CHOICE_ATTACHMENTS, SENT_PICTURES])).toEqual(past);
    expect(pastCardFor("inf:cards:past", past, [])).not.toHaveProperty("carried");
  });
});

// INF-7850's merge-card-files part (`merge-card-files.md`): an older desktop
// view reads a card's file strictly, so a merge card's file reaches it without
// the words its row says beside the version; a view that lists the change keeps them.
describe("merge card file origins", () => {
  const card = cardSchema.parse({
    id: "card-t1-merge",
    taskId: "t1",
    author: "crewmate",
    priority: 30,
    title: "fix: the meter reads on time",
    meta: "now",
    body: "<p>The meter reads on time.</p>",
    actions: [],
    status: "ready",
    createdAt: 1,
    files: [
      {
        id: `t1-${"a".repeat(32)}`,
        name: "meter-guide.md",
        bytes: 812,
        sha256: "a".repeat(64),
        path: `/home/crew/t1/cards/t1-${"a".repeat(32)}.file`,
        origin: "change",
      },
    ],
  });
  const reads = {
    updates: true,
    ended: true,
    annotations: true,
    files: true,
    through: true,
    skipped: true,
    places: true,
    liveReads: true,
    answeredByCrewmate: true,
    sent: true,
    planSteps: true,
  };

  it("leaves the origin out for a view without the change and keeps it for one with it", () => {
    const [older] = legacyCardSnapshot([card], { ...reads, fileOrigins: false }) as {
      files: object[];
    }[];
    // The older view's own strict file shape, as it read cards before the change.
    expect(() => cardFileSchema.omit({ origin: true }).parse(older?.files[0])).not.toThrow();
    expect(older?.files[0]).not.toHaveProperty("origin");
    expect(legacyCardSnapshot([card], { ...reads, fileOrigins: true })).toEqual([card]);
  });
});

// INF-7521's approved plan, part 2 (`sent-files.md`): a captain's line that
// sent a text file carries it by name and size and their words apart from its
// preview, which an older desktop's strict decoder cannot read, so a view that
// does not list the change gets the line as it was, its preview in its text.
describe("sent files compatibility", () => {
  const value = thread();
  const message = value.messages[0];
  if (!message) throw new Error("missing reply");
  const withFile = cardThreadSchema.parse({
    ...value,
    messages: [
      {
        ...message,
        text: "Here is the log\n\n2026-11-29 12:00:07 vite: transformed module",
        words: "Here is the log",
        files: [{ name: "pasted-text.txt", bytes: 4712, pasted: true }],
      },
    ],
  });
  const strictLine = cardMessageSchema.omit({ files: true, words: true }).strict();
  const lineReads = {
    sharing: true,
    annotations: true,
    through: true,
    skipped: true,
    places: true,
    sent: true,
  };

  it("gives a view without the change a line's words and file names, never the preview", () => {
    const older = threadLinesFor(withFile, { ...lineReads, sentFiles: false }) as typeof withFile;
    expect(strictLine.parse(older.messages[0])).toEqual(older.messages[0]);
    expect(older.messages[0]?.text).toBe("Here is the log\n[attached pasted-text.txt]");
    expect(threadLinesFor(withFile, { ...lineReads, sentFiles: true })).toEqual(withFile);
  });

  it("does the same to a pushed thread", () => {
    const channel = "inf:cards:thread";
    const entry = {
      seq: 1,
      channel,
      frame: JSON.stringify({ t: "push", seq: 1, channel, payload: withFile }),
    };
    const reads = {
      updates: true,
      ended: true,
      annotations: true,
      files: true,
      through: true,
      skipped: true,
      places: true,
      liveReads: true,
      answeredByCrewmate: true,
      sent: true,
      fileOrigins: true,
    };
    const pushed = (sentFiles: boolean) =>
      JSON.parse(cardPushFor(entry, OWN_SPELLING, { ...reads, sentFiles })).payload;
    expect(pushed(false).messages[0]).not.toHaveProperty("files");
    expect(pushed(false).messages[0]).not.toHaveProperty("words");
    expect(pushed(true)).toEqual(withFile);
  });

  it("leaves a past card's carried files out for a view without the change", () => {
    const past = pastCardSchema.parse({
      id: "log-card",
      author: "crewmate",
      title: "Which step is slow",
      meta: "now",
      body: "<p>Paste the log.</p>",
      actions: [],
      ending: { how: "chose", at: 2, actionId: "look", label: "Look into it", by: "captain" },
      answers: [],
      carried: { files: [{ name: "pasted-text.txt", bytes: 4712, pasted: true }] },
      messages: [],
    });
    const olderPast = pastCardSchema.extend({
      carried: pastCardSchema.shape.carried.unwrap().omit({ files: true }).strict().optional(),
    });
    const older = pastCardFor("inf:cards:past", past, [CHOICE_ATTACHMENTS, SENT_PICTURES]);
    expect(olderPast.parse(older)).toEqual({ ...past, carried: {} });
    const reads = [CHOICE_ATTACHMENTS, SENT_PICTURES, SENT_FILES];
    expect(pastCardFor("inf:cards:past", past, reads)).toEqual(past);
  });
});

// INF-7986's approved plan moves a plan card's steps for the captain into its
// body, beside its chart (`plan-steps-in-body.md`); an older desktop or phone
// still draws them above the body itself, so it must read them only once.
describe("plan steps compatibility", () => {
  const panel =
    '<section class="inf-plan-steps" data-inf-plan-steps><p class="inf-plan-steps-k">Steps only you can do</p><ul><li><strong>Make the GitHub release tag</strong></li></ul></section>';
  const card = cardSchema.parse({
    id: "card-t1-plan",
    taskId: "t1",
    author: "crewmate",
    priority: 30,
    title: "Plan the export",
    meta: "now",
    body: `<p>Two parts, then the release.</p>${panel}<details><summary>Why</summary></details>`,
    actions: [{ id: "approve", label: "Approve plan", default: true }],
    status: "ready",
    createdAt: 1,
    requiredActions: [
      {
        id: "tag",
        target: "GitHub",
        title: "Make the GitHub release tag",
        consequence: "The release waits.",
        instructions: ["Open the releases page."],
        criterion: "The tag exists.",
        prerequisites: [],
        completion: { kind: "manual", label: "Done" },
      },
    ],
  });
  const reads = {
    updates: true,
    ended: true,
    annotations: true,
    files: true,
    fileOrigins: true,
    through: true,
    skipped: true,
    places: true,
    liveReads: true,
    answeredByCrewmate: true,
    sent: true,
  };
  const entry = {
    seq: 1,
    channel: "inf:cards",
    frame: JSON.stringify({ t: "push", seq: 1, channel: "inf:cards", payload: [card] }),
  };
  const sent = (planSteps: boolean) =>
    JSON.parse(cardPushFor(entry, OWN_SPELLING, { ...reads, planSteps })).payload;

  it("sends an older view the body without the host's steps and keeps the steps it draws itself", () => {
    const [older] = sent(false);
    expect(older.body).toBe(
      "<p>Two parts, then the release.</p><details><summary>Why</summary></details>",
    );
    expect(older.requiredActions).toEqual(card.requiredActions);
  });

  it("sends a view that lists the change the card as it is", () => {
    expect(sent(true)).toEqual([card]);
  });

  it("sends an older view a shown or past plan card without the host's steps", () => {
    const every = ["choice-attachments", "sent-pictures", "past-card-task-key"];
    for (const channel of ["inf:cards:show", "inf:cards:past", "inf:cards:show-past"]) {
      const older = pastCardFor(channel, card, every) as { body: string };
      expect(older.body).toBe(
        "<p>Two parts, then the release.</p><details><summary>Why</summary></details>",
      );
      expect(pastCardFor(channel, card, [...every, "plan-steps-in-body"])).toEqual(card);
    }
  });
});

// `fseventsd-auto-restart.md`: an older view decodes a card's host op strictly, so it gets the
// restart card without the automatic restart's action, and still has the plain restart.
describe("automatic fseventsd restart compatibility", () => {
  const card = cardSchema.parse({
    id: "file-events:work-mac:4487:1795636800000",
    author: "host",
    priority: 30,
    title: "I found a memory problem on Work Mac",
    meta: "Infinitary",
    body: "<p>75 GB</p>",
    actions: [
      {
        id: "restart",
        label: "Restart file change service",
        default: true,
        effect: {
          kind: "host",
          op: "restart-fseventsd",
          arg: "file-events:work-mac:4487:1795636800000",
        },
      },
      {
        id: "restart-automatic",
        label: "Restart and keep it in check",
        effect: {
          kind: "host",
          op: "restart-fseventsd-automatic",
          arg: "file-events:work-mac:4487:1795636800000",
        },
      },
      { id: "later", label: "Not now" },
    ],
    status: "ready",
    createdAt: 1,
  });
  const reads = {
    updates: true,
    ended: true,
    annotations: true,
    files: true,
    fileOrigins: true,
    through: true,
    skipped: true,
    places: true,
    liveReads: true,
    answeredByCrewmate: true,
    sent: true,
    planSteps: true,
  };
  const actions = (fseventsd: boolean, fseventsdAutomatic: boolean) =>
    (
      legacyCardSnapshot([card], { ...reads, fseventsd, fseventsdAutomatic }) as {
        actions: { id: string }[];
      }[]
    )[0]?.actions.map((action) => action.id);

  it("keeps each restart action only for a view that reads it", () => {
    expect(actions(true, true)).toEqual(["restart", "restart-automatic", "later"]);
    expect(actions(true, false)).toEqual(["restart", "later"]);
    expect(actions(false, false)).toEqual(["later"]);
  });
});

// The file viewer (outside issue #623): the host records what a card file's
// bytes say it is (`card-file-kind.md`), which an older desktop's strict card
// file schema refuses, so a view that does not list the change gets every
// card file without it, wherever the file sits; one that lists it keeps it.
describe("what a card file's bytes said it is", () => {
  const report = {
    id: `t1-${"b".repeat(32)}`,
    name: "boiler-service-report.pdf",
    bytes: 32_118,
    sha256: "b".repeat(64),
    path: `/home/crew/t1/cards/t1-${"b".repeat(32)}.file`,
    kind: "pdf",
  };
  const card = cardSchema.parse({
    id: "card-t1-visit",
    taskId: "t1",
    author: "crewmate",
    priority: 30,
    title: "The boiler visit's papers and recordings",
    meta: "now",
    body: "<p>The engineer's report is below.</p>",
    actions: [],
    status: "ready",
    createdAt: 1,
    files: [report],
  });
  const reads = {
    updates: true,
    ended: true,
    annotations: true,
    files: true,
    fileOrigins: true,
    through: true,
    skipped: true,
    places: true,
    liveReads: true,
    answeredByCrewmate: true,
    sent: true,
    planSteps: true,
  };
  const olderFile = cardFileSchema.omit({ kind: true });

  it("leaves the kind out of a pushed card for a view without the change and keeps it for one with it", () => {
    const entry = {
      seq: 1,
      channel: "inf:cards",
      frame: JSON.stringify({ t: "push", seq: 1, channel: "inf:cards", payload: [card] }),
    };
    const sent = (fileKinds: boolean) =>
      JSON.parse(cardPushFor(entry, OWN_SPELLING, { ...reads, fileKinds })).payload;
    // The older view's own strict file shape, as it read cards before the change.
    const { kind: _kind, ...withoutKind } = report;
    expect(olderFile.parse(sent(false)[0].files[0])).toEqual(withoutKind);
    expect(sent(false)[0].files[0]).not.toHaveProperty("kind");
    expect(sent(true)).toEqual([card]);
  });

  it("leaves it out of a task's cards in a pushed task detail", () => {
    const detail = { task: { key: "INF-1" }, cards: [card], past: [{ ...card, files: [report] }] };
    const entry = {
      seq: 2,
      channel: "inf:tasks:detail",
      frame: JSON.stringify({ t: "push", seq: 2, channel: "inf:tasks:detail", payload: detail }),
    };
    const older = JSON.parse(
      cardPushFor(entry, OWN_SPELLING, { ...reads, fileKinds: false }),
    ).payload;
    expect(older.cards[0].files[0]).not.toHaveProperty("kind");
    expect(older.past[0].files[0]).not.toHaveProperty("kind");
    expect(older.cards[0].files[0].name).toBe(report.name);
  });

  it("touches nothing else named kind, and hands back a value with no card file as it was", () => {
    const thread = { notes: [{ kind: "paragraph", excerpt: "The gauge reads 1.2 bar." }] };
    expect(withoutFileKinds(thread)).toBe(thread);
  });
});
