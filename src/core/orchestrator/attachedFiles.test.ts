import { randomUUID } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fakeCrewmate, intentOf, setup, workComputer } from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { asAView } from "../askedFromAView";
import { initAttachmentsDir, keepFiles } from "../attachments";
import { prepareComposerTurn } from "../composerTurn";
import { CaptainPlaces } from "../devices/captainPlaces";
import { ATTACHED_FILE_FIRSTMATE_HINT, withoutFirstmateHint } from "../overflow";
import { LOCAL_MACHINE_ID } from "../session/session";
import { AskStore } from "../storage/askStore";
import { openDatabase } from "../storage/db";
import type { InboxRow } from "../storage/inboxStore";
import { askFiles } from "../storage/sentFiles";
import { TaskEventStore } from "../storage/taskEventStore";
import { TaskService } from "../tasks/taskService";
import { AskCapture, type TurnOrigin } from "./askCapture";
import { keepCarried } from "./cardSubmissionValue";
import { CrewBrief } from "./crewBrief";
import { HANDOVER_UPDATE_REFUSAL, handOverFiles } from "./pictureHandover";
import { turnOriginOf } from "./turnOrigins";
import { renderWake, withAttachmentsKept, withHandedNamed } from "./wakes";

describe("any file attached to a message (INF-8893 part 1)", () => {
  it("prepareComposerTurn keeps private copies, adds [attached file: name, size] + firstmate hint without local path, and keeps receipt clean", () => {
    const dir = scratchDir("infinitary-any-file-turn-");
    initAttachmentsDir(join(dir, "attachments"));
    const pdf = Buffer.from("%PDF-1.7\n%sample-bytes-12345");
    const turn = prepareComposerTurn({
      text: "Summarize this PDF",
      attachedFiles: [{ name: "report.pdf", data: pdf.toString("base64") }],
    });
    expect(turn.messageFiles).toHaveLength(1);
    expect(turn.messageFiles[0]?.kind).toBe("file");
    expect(turn.text).toContain(`[attached file: report.pdf, ${pdf.length} B]`);
    expect(turn.text).toContain(ATTACHED_FILE_FIRSTMATE_HINT);
    expect(turn.text).not.toContain(turn.messageFiles[0]?.path ?? "missing");
    expect(turn.receipt).toBe("Summarize this PDF");
    expect(withoutFirstmateHint(turn.text)).not.toContain(ATTACHED_FILE_FIRSTMATE_HINT);
  });

  it("AskStore keeps kind 'file' in images_json, skips it in picturesOf, and exposes it in messageFiles and Files you sent", () => {
    const dir = scratchDir("infinitary-any-file-ask-");
    initAttachmentsDir(join(dir, "attachments"));
    const db = openDatabase(join(dir, "db"));
    try {
      const asks = new AskStore(db);
      const specBytes = Buffer.from("%PDF-1.7\x00\x01");
      const [kept] = keepFiles(randomUUID(), [
        { name: "spec.pdf", data: specBytes.toString("base64") },
      ]);
      if (!kept) throw new Error("no kept file");
      asks.insert({
        id: "ask-file-1",
        at: 1_000,
        text: "Read this\n\n[attached file: spec.pdf, 11 B]",
        images: [],
        attachments: [],
        messageFiles: [kept],
        hintTaskId: null,
        taskId: null,
        attachedVia: null,
        attachedAt: null,
        turnState: "open",
        delivery: "pending",
        deliveryFacts: { entries: [], receipt: "Read this" },
        noticeCardId: null,
        followed: true,
        continues: null,
        answerCardId: null,
        acceptedAt: null,
        answeredAt: null,
        crewmateAskedAt: null,
      });
      const row = asks.get("ask-file-1");
      expect(row?.images).toEqual([]);
      expect(row?.attachments).toEqual([]);
      expect(row?.messageFiles).toEqual([kept]);
      const rawJson = (
        db.prepare("SELECT images_json FROM captain_asks WHERE id = ?").get("ask-file-1") as {
          images_json: string | null;
        }
      ).images_json;
      expect(askFiles(rawJson)).toEqual([{ name: "spec.pdf", bytes: specBytes.length }]);
    } finally {
      db.close();
    }
  });

  it("keepCarried stores kept copies for card choices and populates sentFiles and keptFiles", () => {
    const dir = scratchDir("infinitary-any-file-choice-");
    initAttachmentsDir(join(dir, "attachments"));
    const deckBytes = Buffer.from("%PDF-1.7\x00");
    const carried = keepCarried({
      attachedFiles: [{ name: "deck.pdf", data: deckBytes.toString("base64") }],
    });
    expect(carried.record.sentFiles).toEqual([{ name: "deck.pdf", bytes: deckBytes.length }]);
    expect(carried.record.keptFiles).toHaveLength(1);
    expect(carried.record.keptFiles?.[0]?.kind).toBe("file");
    expect(carried.record.files).toContain(`[attached file: deck.pdf, ${deckBytes.length} B]`);
    expect(carried.record.files).toContain(ATTACHED_FILE_FIRSTMATE_HINT);
  });

  it("CrewBrief delivers kind 'file' copies with name, size, and path, reports gone copies plainly, and refuses computers that cannot receive handed files", async () => {
    const dir = scratchDir("infinitary-any-file-brief-");
    initAttachmentsDir(join(dir, "attachments"));
    const budgetBytes = Buffer.from("%PDF-1.7\x00\x02\x03");
    const [kept] = keepFiles(randomUUID(), [
      { name: "budget.pdf", data: budgetBytes.toString("base64") },
    ]);
    if (!kept) throw new Error("no kept");
    const delivered: Array<{ path: string; name: string; sha256: string }> = [];
    const makeBrief = (machine: string, takesHandover = true) =>
      new CrewBrief(
        {
          tasks: {
            get: () => undefined,
            graph: { discoveredOrigins: () => [], replacedPredecessors: () => [] },
            capture: { pictures: () => [], messageFiles: () => [] },
          } as unknown as ConstructorParameters<typeof CrewBrief>[0]["tasks"],
          machines: {
            sourceFile: true,
            takesHandover: () => takesHandover,
          } as unknown as ConstructorParameters<typeof CrewBrief>[0]["machines"],
        } as ConstructorParameters<typeof CrewBrief>[0],
        {
          cards: {} as never,
          machineOf: () => machine,
          deliverHandover: async (_taskId, path, name, sha256) => {
            delivered.push({ path, name, sha256 });
            return { file: name, path: `/handover/${name}` };
          },
          knowledgeFor: () => undefined,
          backendOf: () => undefined,
        },
      );

    // Works identically on home machine ("local") and work machine ("mac-mini-1").
    for (const machine of ["local", "mac-mini-1"]) {
      const result = await makeBrief(machine, true).briefPictures("t1", [], [kept]);
      expect(result.section).toContain(
        `Attached file budget.pdf (${budgetBytes.length} B): /handover/budget.pdf (copy in your hand-over folder).`,
      );
    }
    expect(delivered).toHaveLength(2);

    // Refuses a work computer that cannot receive handed files.
    await expect(makeBrief("old-work", false).briefPictures("t1", [], [kept])).rejects.toThrow(
      HANDOVER_UPDATE_REFUSAL,
    );

    // Gone copy is said plainly rather than crashing or pretending it arrived.
    rmSync(kept.path);
    const goneResult = await makeBrief("local", true).briefPictures("t1", [], [kept]);
    expect(goneResult.section).toContain(
      `Attached file budget.pdf (${budgetBytes.length} B): its saved copy is gone or changed and could not be delivered.`,
    );
  });

  it("steer handover delivers attached files and renders delivered and missing file lines on attachments-kept", async () => {
    const dir = scratchDir("infinitary-any-file-steer-");
    initAttachmentsDir(join(dir, "attachments"));
    const [okFile, goneFile] = keepFiles(randomUUID(), [
      { name: "ok.pdf", data: Buffer.from("%PDF-ok").toString("base64") },
      { name: "gone.pdf", data: Buffer.from("%PDF-gone").toString("base64") },
    ]);
    if (!okFile || !goneFile) throw new Error("missing kept");
    writeFileSync(goneFile.path, "tampered");

    const deliver = vi.fn(async (_path: string, name: string) => `/handover/${name}`);
    const result = await handOverFiles({ receives: true, deliver }, [okFile, goneFile]);
    expect(result.handed).toEqual([{ name: "ok.pdf", bytes: 7, path: "/handover/ok.pdf" }]);
    expect(result.missing).toEqual([{ name: "gone.pdf", bytes: 9 }]);

    const pending = withAttachmentsKept("Check these files", [], 0, 0, { pendingFiles: 2 });
    const revised = withHandedNamed(pending, [], 0, {
      handedFiles: result.handed,
      missingFiles: result.missing,
    });
    const rendered = renderWake(revised);
    expect(rendered).toContain(
      "Attached file ok.pdf (7 B): /handover/ok.pdf (copy in your hand-over folder).",
    );
    expect(rendered).toContain(
      "Attached file gone.pdf (9 B): its saved copy is gone or changed and could not be delivered.",
    );
  });

  it("TaskCapture.messageFiles reads keptFiles from card_resolved and skips refused ask events", () => {
    const dir = scratchDir("infinitary-any-file-capture-");
    initAttachmentsDir(join(dir, "attachments"));
    const db = openDatabase(join(dir, "db"));
    try {
      const tasks = new TaskService({ db, strict: true });
      const task = tasks.create({
        id: randomUUID(),
        title: "Capture files",
        goal: "Check taskCapture.messageFiles",
        prompt: "Check taskCapture.messageFiles",
        repoId: null,
        startPolicy: "on-request",
      });
      const [askKept] = keepFiles(randomUUID(), [
        { name: "accepted.pdf", data: Buffer.from("%PDF-accepted").toString("base64") },
      ]);
      const [refusedKept] = keepFiles(randomUUID(), [
        { name: "refused.pdf", data: Buffer.from("%PDF-refused").toString("base64") },
      ]);
      const [choiceKept] = keepFiles(randomUUID(), [
        { name: "choice.pdf", data: Buffer.from("%PDF-choice").toString("base64") },
      ]);
      if (!askKept || !refusedKept || !choiceKept) throw new Error("missing kept");

      const baseAsk = {
        at: 1_000,
        text: "Check attached file",
        images: [],
        attachments: [],
        hintTaskId: null,
        taskId: task.id,
        attachedVia: null,
        attachedAt: null,
        turnState: "open" as const,
        delivery: "pending" as const,
        deliveryFacts: { entries: [] },
        noticeCardId: null,
        followed: true,
        continues: null,
        answerCardId: null,
        acceptedAt: null,
        answeredAt: null,
        crewmateAskedAt: null,
      };
      const asks = new AskStore(db);
      const events = new TaskEventStore(db);
      asks.insert({ ...baseAsk, id: "ask-ok", messageFiles: [askKept] });
      asks.insert({ ...baseAsk, id: "ask-refused", messageFiles: [refusedKept] });

      events.insert({
        taskId: task.id,
        at: 1_000,
        actor: "captain",
        kind: "ask",
        ref: "ask-ok",
        text: "Accepted ask",
      });
      events.insert({
        taskId: task.id,
        at: 1_001,
        actor: "captain",
        kind: "ask",
        ref: "ask-refused",
        text: "Refused ask",
        data: { refused: true },
      });
      events.insert({
        taskId: task.id,
        at: 1_002,
        actor: "captain",
        kind: "card_resolved",
        ref: "card-1",
        text: "Approved",
        data: { carried: { keptFiles: [choiceKept] } },
      });

      expect(tasks.capture.messageFiles(task.id)).toEqual([askKept, choiceKept]);
    } finally {
      db.close();
    }
  });

  it("carries kept files from a first-mate card-choice or answer-closed wake into AskCapture.actionFiles", () => {
    const dir = scratchDir("infinitary-any-file-choice-origin-");
    initAttachmentsDir(join(dir, "attachments"));
    const db = openDatabase(join(dir, "db"));
    try {
      const tasks = new TaskService({ db, strict: true });
      const carriedA = keepCarried({
        attachedFiles: [{ name: "brief-a.pdf", data: Buffer.from("%PDF-A").toString("base64") }],
      });
      const carriedB = keepCarried({
        attachedFiles: [{ name: "brief-b.pdf", data: Buffer.from("%PDF-B").toString("base64") }],
      });
      const baseRow = {
        v: 1 as const,
        recipient: "firstmate",
        ref: null,
        text: "",
        createdAt: 1_000,
        deliveredAt: null,
        attempts: 0,
        lastAttemptAt: null,
        escalatedAt: null,
        failures: 0,
        failingSince: null,
        nextAttemptAt: null,
        cuts: 0,
        refusals: 0,
        stuckAt: null,
        crashes: 0,
        stuckCrashes: null,
      };
      const originA = turnOriginOf(
        {
          ...baseRow,
          id: 1,
          origin: "captain",
          facts: {
            kind: "card-choice",
            to: "firstmate",
            source: "chrome",
            card: { id: "card-fm-a", title: "Pick an option" },
            choice: { id: "go", label: "Go", carried: carriedA.record },
          },
        } satisfies InboxRow,
        () => undefined,
      );
      const originB = turnOriginOf(
        {
          ...baseRow,
          id: 2,
          origin: "agent",
          facts: {
            kind: "answer-closed",
            handoff: {
              version: 1,
              event: "answer_task_closed",
              task: { id: "t-plan", key: "INF-1", title: "Plan" },
              card: { id: "card-plan-b", title: "Approve plan" },
              choice: { id: "approve", label: "Approve", effect: null },
              close: { status: "done", reason: "answered", actor: "captain" },
            },
            carried: carriedB.record,
          },
        } satisfies InboxRow,
        () => undefined,
      );
      expect(originA?.origin).toMatchObject({
        kind: "chose",
        keptFiles: carriedA.record.keptFiles,
      });
      expect(originB?.origin).toMatchObject({
        kind: "chose",
        keptFiles: carriedB.record.keptFiles,
      });

      let read: TurnOrigin[] = originA ? [originA] : [];
      const capture = new AskCapture(tasks, undefined, () => read);
      // Solo first-mate card-choice wake: actionFiles() carries its kept files for steer,
      // and startOrigin() carries keptFiles onto the task's saved origin for immediate or queued starts.
      expect(capture.current()).toBeUndefined();
      expect(capture.actionFiles()).toEqual(carriedA.record.keptFiles);
      const savedOrigin = capture.startOrigin();
      expect(savedOrigin).toBeDefined();

      // A task started from that choice that waits in the queue or resumes after relaunch
      // has no in-memory message.files; its saved origin still gives TaskCapture.messageFiles
      // and CrewBrief.briefPictures the kept copy.
      const queuedTask = tasks.create({
        id: randomUUID(),
        title: "Queued choice task",
        goal: "Read choice PDF after waiting in line",
        prompt: "Read choice PDF after waiting in line",
        repoId: null,
        startPolicy: "on-request",
      });
      if (!savedOrigin) throw new Error("missing savedOrigin");
      tasks.capture.saveOrigin(queuedTask.id, savedOrigin);
      expect(tasks.capture.messageFiles(queuedTask.id)).toEqual(carriedA.record.keptFiles);

      // Two unrelated choices without naming an origin: never guesses, returns [].
      read = [originA, originB].filter((o): o is TurnOrigin => o !== undefined);
      expect(capture.actionFiles()).toEqual([]);

      // Naming an explicit origin pins that choice's kept files alone.
      expect(capture.withAsk(undefined, () => capture.actionFiles(), originB)).toEqual(
        carriedB.record.keptFiles,
      );
    } finally {
      db.close();
    }
  });

  it("persists kind 'reference' on AskStore and ChoiceCarriedRecord without copying and formats unified home/work brief lines", async () => {
    const dir = scratchDir("infinitary-attached-refs-");
    const attachDir = join(dir, "attachments");
    initAttachmentsDir(attachDir);
    const db = openDatabase(join(dir, "db"));
    try {
      const asks = new AskStore(db);
      const tasks = new TaskService({ db, strict: true });
      const sha256 = "e".repeat(64);
      const bigBytes = 42 * 1024 * 1024;

      // Passing a paired work computer ("MacBook Pro") as sourceComputer.
      const turn = prepareComposerTurn(
        {
          text: "Process this archive",
          attachedFiles: [
            {
              kind: "reference",
              name: "logs.tar.gz",
              path: "/Users/me/Downloads/logs.tar.gz",
              bytes: bigBytes,
              sha256,
            },
          ],
        },
        { computer: "MacBook Pro", computerId: "dev-mbp" },
      );
      expect(turn.text).toContain(
        "[attached file: logs.tar.gz, 42.0 MB, stays on MacBook Pro: /Users/me/Downloads/logs.tar.gz]",
      );
      expect(turn.text).toContain("its brief tells it how to copy the file");
      expect(withoutFirstmateHint(turn.text)).not.toContain("you cannot open attached files");

      const askId = randomUUID();
      asks.insert({
        id: askId,
        at: 2_000,
        text: turn.text,
        images: [],
        attachments: [],
        messageFiles: turn.messageFiles,
        hintTaskId: null,
        taskId: null,
        attachedVia: null,
        attachedAt: null,
        turnState: "open",
        delivery: "pending",
        deliveryFacts: { entries: [], receipt: turn.receipt },
        noticeCardId: null,
        followed: true,
        continues: null,
        answerCardId: null,
        acceptedAt: null,
        answeredAt: null,
        crewmateAskedAt: null,
      });
      const readBack = asks.get(askId);
      expect(readBack?.messageFiles).toEqual([
        {
          kind: "reference",
          name: "logs.tar.gz",
          path: "/Users/me/Downloads/logs.tar.gz",
          bytes: bigBytes,
          sha256,
          computer: "MacBook Pro",
          computerId: "dev-mbp",
        },
      ]);
      // Skipped by picturesOf, shown in Files you sent.
      expect(readBack?.attachments).toEqual([]);
      const raw = db.prepare("SELECT images_json FROM captain_asks WHERE id = ?").get(askId) as {
        images_json: string | null;
      };
      expect(askFiles(raw.images_json)).toEqual([{ name: "logs.tar.gz", bytes: bigBytes }]);

      // Choice carried reference round-trips through keepCarried -> TaskCapture.messageFiles.
      const carried = keepCarried(
        {
          attachedFiles: [
            {
              kind: "reference",
              name: "model.bin",
              path: "/Users/home/model.bin",
              bytes: 100 * 1024 * 1024,
              sha256: "f".repeat(64),
            },
          ],
        },
        { computer: "home", computerId: "local" },
      );
      expect(carried.record.keptFiles).toEqual([
        {
          kind: "reference",
          name: "model.bin",
          path: "/Users/home/model.bin",
          bytes: 100 * 1024 * 1024,
          sha256: "f".repeat(64),
          computer: "home",
          computerId: "local",
        },
      ]);
      const task = tasks.create({
        id: randomUUID(),
        title: "Use referenced archive",
        goal: "Read referenced archive",
        prompt: "Read referenced archive",
        repoId: null,
        startPolicy: "on-request",
      });
      tasks.capture.saveOrigin(task.id, {
        kind: "chose",
        cardId: "card-fm-ref",
        card: "Pick",
        choice: "Go",
        keptFiles: carried.record.keptFiles,
      });
      expect(tasks.capture.messageFiles(task.id)).toEqual(carried.record.keptFiles);

      // AskCapture.actionFiles() preserves kind "reference" from asks and card-choice origins for steer_crewmate.
      const captureFromAsk = new AskCapture(tasks);
      expect(captureFromAsk.withAsk(askId, () => captureFromAsk.actionFiles())).toEqual(
        turn.messageFiles,
      );
      const captureFromChoice = new AskCapture(tasks, undefined, () => [
        {
          origin: {
            kind: "chose",
            cardId: "card-fm-ref",
            card: "Pick",
            choice: "Go",
            keptFiles: carried.record.keptFiles,
          },
          refs: ["card-fm-ref"],
        },
      ]);
      expect(captureFromChoice.actionFiles()).toEqual(carried.record.keptFiles);
    } finally {
      db.close();
    }
  });

  it("CaptainPlaces.sourceComputer stamps home, chosen homeName, and authenticated paired views", () => {
    let homeName: string | undefined;
    const places = new CaptainPlaces({
      devices: () => [{ id: "dev-mbp", name: "MacBook Pro", system: "macos" }],
      homeName: () => homeName,
      now: () => 1_000,
    });
    expect(places.sourceComputer()).toEqual({ computer: "home", computerId: LOCAL_MACHINE_ID });
    homeName = "Studio Mac";
    expect(places.sourceComputer()).toEqual({
      computer: "Studio Mac",
      computerId: LOCAL_MACHINE_ID,
    });
    expect(asAView(() => places.sourceComputer(), { view: "dev-mbp" })).toEqual({
      computer: "MacBook Pro",
      computerId: "dev-mbp",
    });
  });

  it("CrewSteer.steerCrewmate delivers infinitary-files-axi get across computers and direct-read on the same computer", async () => {
    const sha256 = "b".repeat(64);
    const ref = {
      kind: "reference" as const,
      name: "dataset.tar",
      path: "/Users/me/dataset.tar",
      bytes: 40 * 1024 * 1024,
      sha256,
      computer: "home",
      computerId: LOCAL_MACHINE_ID,
    };

    // Cross-computer steer: task placed on a paired work computer ("mini-device").
    const remoteCrewmate = fakeCrewmate();
    const remote = setup(remoteCrewmate, {
      machines: workComputer("mini-device", "Studio Mac mini", {}),
    });
    const { taskId: remoteTaskId } = await remote.supervisor.intake.commission({
      title: "Analyze remote archive",
      intent: intentOf("analyze the remote archive"),
    });
    await vi.waitFor(() => expect(remoteCrewmate.promptCalls).toHaveLength(1));
    remote.tasks.placement.setDevice(remoteTaskId, "mini-device");
    await remote.supervisor.steer.steerCrewmate(remoteTaskId, "Use this archive", "firstmate", {
      attachedFiles: [ref],
    });
    expect(remoteCrewmate.steer).toHaveBeenCalledTimes(1);
    const remoteMsg = remoteCrewmate.steer.mock.calls[0]?.[0] ?? "";
    expect(remoteMsg).toContain("infinitary-files-axi get home:/Users/me/dataset.tar");
    expect(remoteMsg).toContain(`expected sha256 ${sha256}`);
    expect(remoteMsg).toContain("out of reach");

    // Same-computer steer: task placed on the home computer (LOCAL_MACHINE_ID).
    const localCrewmate = fakeCrewmate();
    const local = setup(localCrewmate);
    const { taskId: localTaskId } = await local.supervisor.intake.commission({
      title: "Analyze local archive",
      intent: intentOf("analyze the local archive"),
    });
    await vi.waitFor(() => expect(localCrewmate.promptCalls).toHaveLength(1));
    await local.supervisor.steer.steerCrewmate(localTaskId, "Use this archive", "firstmate", {
      attachedFiles: [ref],
    });
    expect(localCrewmate.steer).toHaveBeenCalledTimes(1);
    const localMsg = localCrewmate.steer.mock.calls[0]?.[0] ?? "";
    expect(localMsg).toContain("stays on this computer (home) at /Users/me/dataset.tar");
    expect(localMsg).toContain("Read it there directly with your own tools");
    expect(localMsg).toContain(`expected sha256 ${sha256}`);
    expect(localMsg).toContain("if the file is missing or changed, say so plainly");
  });
});
