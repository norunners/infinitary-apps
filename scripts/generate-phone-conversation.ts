import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openModuleRunner, REPO_ROOT } from "./moduleRunner.ts";
import { staleGeneratedFile } from "./github-errors.ts";
import { ANDROID_APP_FIXTURES, ANDROID_KIT_FIXTURES, keepGenerated } from "./phone-android.ts";

/**
 * INF-6366: the phone's strip and Conversation read the computer's conversation (`inf:conversation:thread`) and
 * its last turn (`inf:conversation:last-turn`). This records both as the core answers them, after the captain's
 * acts are written by their real owners - the capture side for messages, the card service for presses and lines -
 * so the phone package's tests replay real readings (`PhoneConversationTests`). `takeBack` is a second conversation
 * where a message was replaced before any turn read it and the replacement was then taken back (INF-6763's plan,
 * part 3; `PhoneTakeBackTests`). `sent` is a third, where the captain sent a long paste with a message and pictures
 * and a paste on lines under a card (INF-7521's plan, parts 2 and 3; `PhoneSentTests`). `notePressed` is the first
 * conversation as a phone reads it on each side of the captain's Got it on a note, for the Android Conversation that
 * reads again when the strip's page changes (INF-13078; `PhoneSessionStripTest`, `PhoneScreensTest`). The journeys'
 * own reply-reading rounds (`seedReplyReading`), a long question and a message that sent only a picture, are a
 * fourth, which only the Android app's screen tests replay (`PhoneScreensTest`), so they are written to its test
 * resources alone.
 */
const OUT = join(REPO_ROOT, "ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures/PhoneConversation.generated.json");
const REPLY_READING = `${ANDROID_APP_FIXTURES}/PhoneReplyReading.generated.json`;

const runner = await openModuleRunner();
try {
  const at = (path: string) => join(REPO_ROOT, path);
  const { freshDatabase } = await runner.import<typeof import("../tests/helpers/database.ts")>(at("tests/helpers/database.ts"));
  const { CardService } = await runner.import<typeof import("../src/core/orchestrator/cardService.ts")>(at("src/core/orchestrator/cardService.ts"));
  const { seedTask } = await runner.import<typeof import("../src/core/tasks/seedTask.ts")>(at("src/core/tasks/seedTask.ts"));
  const { TaskService } = await runner.import<typeof import("../src/core/tasks/taskService.ts")>(at("src/core/tasks/taskService.ts"));
  const { CardStore } = await runner.import<typeof import("../src/core/storage/cardStore.ts")>(at("src/core/storage/cardStore.ts"));
  const { initOverflowDir, withPastedFiles } = await runner.import<typeof import("../src/core/overflow.ts")>(at("src/core/overflow.ts"));
  const { initAttachmentsDir, keepImages } = await runner.import<typeof import("../src/core/attachments.ts")>(at("src/core/attachments.ts"));
  const { prepareComposerTurn } = await runner.import<typeof import("../src/core/composerTurn.ts")>(at("src/core/composerTurn.ts"));
  const { transcriptLines } = await runner.import<typeof import("../src/core/tasks/crewTranscript.ts")>(at("src/core/tasks/crewTranscript.ts"));
  const { sentFilesOf } = await runner.import<typeof import("../src/shared/attachments.ts")>(at("src/shared/attachments.ts"));
  const { readConversation } = await runner.import<typeof import("../src/core/storage/conversationRead.ts")>(at("src/core/storage/conversationRead.ts"));
  const { seedReplyReading } = await runner.import<typeof import("../tests/helpers/replyReading.ts")>(at("tests/helpers/replyReading.ts"));
  const { inLanguage } = await runner.import<typeof import("../src/shared/i18n/current.ts")>(at("src/shared/i18n/current.ts"));
  const { SOURCE_LANGUAGE } = await runner.import<typeof import("../src/shared/i18n/languages.ts")>(at("src/shared/i18n/languages.ts"));
  const m = await runner.import<typeof import("../src/shared/i18n/messages.generated.ts")>(at("src/shared/i18n/messages.generated.ts"));
  type Card = import("../src/shared/cards.ts").Card;
  type MessageFile = import("../src/core/overflow.ts").MessageFile;
  /** One transparent pixel, a real PNG. */
  const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HJ3AAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=";

  // A fixed clock, so the readings are the same on every run; the card service reads Date.now in places.
  let clock = Date.UTC(2026, 10, 22, 17);
  const realNow = Date.now;
  Date.now = () => clock;
  const tick = (ms = 60_000) => (clock += ms);
  try {
    const db = freshDatabase();
    const tasks = new TaskService({ db, strict: true, now: () => clock });
    const cards = new CardService({
      now: () => clock,
      tasks,
      cardStore: new CardStore(db),
      syncCaptainGate: () => {},
      closeAnsweredTask: () => false,
      settleFacts: () => undefined,
      followupNotice: () => undefined,
      broadcastCrewCounts: () => {},
      broadcastEvent: () => {},
      broadcastCards: () => {},
      broadcastThread: () => {},
    });
    seedTask(tasks, { id: "panel", title: "Chart the backlog", status: "running" });
    const message = (id: string, text: string, reply?: { text: string; words?: string }) => {
      tasks.capture.openAsk({ id, text, at: tick() });
      if (reply) tasks.capture.setAskReply(id, { ...reply, eligibility: "completed" });
    };
    const crewCard = (id: string, title: string): Card => {
      tick();
      const emitted = cards.emitCrewmateCard("panel", {
        id,
        title,
        body: "<p>A panel that charts the backlog.</p>",
        actions: [
          { id: "build", label: "Approve and build", default: true },
          { id: "defer", label: "Save and defer" },
        ],
      }, "model");
      cards.closeOut({ kind: "crewmate", taskId: "panel" }, "report");
      return cards.shown(emitted) as Card;
    };

    message("ask-1", "can a panel track my backlog?", { text: "Yes. I started a plan for it." });
    const plan = crewCard("plan", "A panel that charts your backlog");
    tick();
    cards.resolve(plan, "build", "build");
    const asked = crewCard("asked", "Which chart reads best?");
    tick();
    cards.addMessage(asked.id, "captain", "use bars, not lines");
    tick();
    cards.addMessage(asked.id, "crewmate", "Bars it is.");
    // The next day: a line typed under the first mate's own card, saved as a message and a card line.
    tick(24 * 60 * 60_000);
    const reminders = cards.addFirstmateCard({ title: "Your reminders", body: "<p>One reminder on Friday.</p>", actions: [] });
    tick();
    const line = cards.addMessage(reminders, "captain", "move it to Monday");
    tasks.capture.openAsk({ id: "under-card", text: "move it to Monday", at: line.at, typedUnder: { cardId: reminders, line: line.id } });
    tasks.capture.setAskReply("under-card", { text: "Moved to Monday.", eligibility: "completed" });
    tick();
    cards.addMessage(reminders, "firstmate", "Moved to Monday at 9:00 AM.");
    tick();
    const note = cards.addFirstmateCard({ title: "Usage this week", body: "<p>Light so far.</p>", actions: [] });
    tick();
    // A phone's reads: the cards, the strip's two rounds and the sheet's page of the default size. The press sends no
    // message, so the last turn is the same on both sides.
    const asPhoneReads = () => ({ cards: cards.snapshot(), strip: readConversation(db, { limit: 2 }), page: readConversation(db) });
    const beforePress = { lastTurn: tasks.capture.lastTurn(), ...asPhoneReads() };
    cards.pressNote(cards.shown(note) as Card);
    const afterPress = asPhoneReads();
    // A card still waiting on the captain: it is no round, and the Cards view lists it from the cards the phone holds.
    crewCard("waiting", "Which project goes first?");
    message("ask-2", "also remind me to check usage on friday", {
      text: "All set. I'll remind you Friday at 9:00 AM.",
      words: "All set.\nI'll remind you Friday at 9:00 AM.",
    });

    const whole = readConversation(db);
    // Pages of three, each read from the oldest round of the page before, as the phone reads them back.
    const pages = [readConversation(db, { limit: 3 })];
    while (pages.at(-1)!.more) {
      const oldest = pages.at(-1)!.rounds.at(-1)!;
      pages.push(readConversation(db, { before: { at: oldest.at, id: oldest.id }, limit: 3 }));
    }
    // The take back's own owners: a replacement saves with `correctionOf`, which takes the message back in the same
    // write; the withdrawn line is the reply `TakeBacks` saves for a message no turn read; `takeBack` marks the newest.
    const backDb = freshDatabase();
    const back = new TaskService({ db: backDb, strict: true, now: () => clock });
    back.capture.openAsk({ id: "ask-first", text: "chart the open tasks", at: tick() });
    back.capture.openAsk({ id: "ask-edit", text: "chart the open tasks by project", at: tick(20_000), correctionOf: "ask-first" });
    back.capture.setAskReply("ask-first", {
      text: inLanguage(SOURCE_LANGUAGE, () => m.shellLastTurnRevertedUnread()),
      eligibility: "completed",
      withdrawn: true,
    });
    tick(10_000);
    back.capture.takeBack("ask-edit");
    // The kept copies go to a folder of the run's own, whose place the reading never names but a preview's pointer does.
    const kept = mkdtempSync(join(tmpdir(), "phone-conversation-"));
    initOverflowDir(join(kept, "overflow"));
    initAttachmentsDir(join(kept, "attachments"));
    const sentDb = freshDatabase();
    const sentTasks = new TaskService({ db: sentDb, strict: true, now: () => clock });
    const sentCards = new CardStore(sentDb);
    const log = Array.from({ length: 60 }, (_, i) => `12:${String(i).padStart(2, "0")}:07 build: transformed page${i}.tsx in ${40 + i} ms`).join("\n");
    const layout = "layout";
    sentCards.upsert({
      id: layout,
      author: "firstmate",
      meta: "firstmate",
      priority: 30,
      title: "Which layout reads best?",
      body: "<p>One column or two.</p>",
      status: "ready",
      createdAt: tick(),
      actions: [],
    });
    sentCards.appendMessage({
      cardId: layout,
      who: "captain",
      text: "like this one\n[attached 2 pictures]",
      captainText: "like this one",
      attachments: keepImages("phone-fixture-line", [
        { mimeType: "image/png", data: PIXEL, name: "IMG_2041.png" },
        { mimeType: "image/png", data: PIXEL, name: "" },
      ]),
      at: tick(),
    });
    const lineFiles: MessageFile[] = [];
    sentCards.appendMessage({
      cardId: layout,
      who: "captain",
      text: withPastedFiles("here is the build log", [{ text: log }], lineFiles, "firstmate"),
      captainText: "here is the build log",
      files: lineFiles,
      at: tick(),
    });
    // The message box's own turn, with the receipt it keeps for a message that sent a cut file.
    const pasted = prepareComposerTurn({
      text: "why is the build slow?",
      files: [{ text: log }, { name: "vite.config.ts", text: "export default {};\n" }],
    });
    sentTasks.capture.openAsk({
      id: "ask-paste",
      text: pasted.text,
      ...(pasted.receipt !== undefined ? { receipt: pasted.receipt } : {}),
      captainText: pasted.captainText,
      messageFiles: pasted.messageFiles,
      at: tick(),
    });
    // Two replies under a crewmate's card as its Crewmate tab reads them: one with words and a pasted log, one the log alone.
    seedTask(sentTasks, { id: "speed", title: "Speed up the build", status: "running" });
    for (const words of ["here is the build log", ""]) {
      const steerFiles: MessageFile[] = [];
      const text = withPastedFiles(words, [{ text: log }], steerFiles, "crewmate");
      sentTasks.turns.recordSteer("speed", {
        text,
        actor: "captain",
        outcome: "mid-turn",
        via: "thread",
        decision: null,
        cardId: layout,
        inboxId: null,
        words: { from: 0, to: words.length },
        files: sentFilesOf(steerFiles),
      });
      tick();
    }
    const steers = sentTasks.timeline("speed").filter((event) => event.kind === "steered");
    const sent = {
      lastTurn: sentTasks.capture.lastTurn(),
      strip: readConversation(sentDb, { limit: 2 }),
      thread: sentCards.messages(layout),
      crew: transcriptLines([], "", steers, [], false),
    };
    rmSync(kept, { recursive: true, force: true });
    const reading = {
      lastTurn: tasks.capture.lastTurn(),
      whole,
      pages,
      // The newest page the strip reads, two rounds (the plan's rounds at rest).
      strip: readConversation(db, { limit: 2 }),
      cards: cards.snapshot(),
      takeBack: { lastTurn: back.capture.lastTurn(), strip: readConversation(backDb, { limit: 2 }) },
      sent,
      // Last, so the stable stand-ins numbered by first appearance above stay as they were.
      notePressed: { before: beforePress, after: afterPress },
    };
    // The core draws card ids and offer ids at random; each gets a stable stand-in, the same one wherever it recurs.
    const stable = new Map<string, string>();
    const files = new Map<string, string>();
    const text = `${JSON.stringify(reading, null, 2)}\n`
      .replaceAll(kept, "/kept")
      .replace(/(\/kept\/overflow\/[a-z-]+-)([0-9a-f]{8})\.txt/g, (_, name, id) => {
        if (!files.has(id)) files.set(id, String(files.size + 1).padStart(8, "0"));
        return `${name}${files.get(id)}.txt`;
      })
      .replace(/card-fm-(\d+)-[0-9a-f]{6}\b/g, (_, n) => `card-fm-${n}`)
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => {
        if (!stable.has(id)) stable.set(id, `00000000-0000-4000-8000-${String(stable.size + 1).padStart(12, "0")}`);
        return stable.get(id)!;
      });
    if (process.argv.includes("--check")) {
      let current = "";
      try { current = readFileSync(OUT, "utf8"); } catch {}
      if (current !== text) throw staleGeneratedFile(OUT, "node scripts/generate-phone-conversation.ts");
    } else writeFileSync(OUT, text);
    // The Android kit's tests replay the same readings (docs/android-build.md, "Generated files").
    keepGenerated(`${ANDROID_KIT_FIXTURES}/PhoneConversation.generated.json`, text, "node scripts/generate-phone-conversation.ts");
    const readingDb = freshDatabase();
    const readingTasks = new TaskService({ db: readingDb, strict: true, now: () => clock });
    seedReplyReading(readingTasks);
    const replyReading = { lastTurn: readingTasks.capture.lastTurn(), page: readConversation(readingDb) };
    keepGenerated(REPLY_READING, `${JSON.stringify(replyReading, null, 2)}\n`, "node scripts/generate-phone-conversation.ts");
  } finally {
    Date.now = realNow;
  }
} finally {
  await runner.close();
}
