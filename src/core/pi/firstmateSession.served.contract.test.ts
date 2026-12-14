import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { mockModelsJson } from "../../../tests/e2e/mockModels";
import { startMockProvider } from "../../../tests/e2e/mockProvider";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seatSpec } from "../../../tests/helpers/seatSession";
import { createPiSessionFactory } from "./session";

/**
 * R2 provenance against real Pi (no mocked SDK): where a served input landed
 * is read from the session Pi actually wrote. The prompt's entry holds the
 * exact text, its parent is the tip of the prefix the model was sent, and
 * the prefix fingerprint is the messages that preceded it.
 */

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

type Entry = { type: string; id: string; parentId: string | null; message?: unknown };

function messageBranch(byId: Map<string, Entry>, entryId: string | null): unknown[] {
  const branch: unknown[] = [];
  for (
    let at = entryId ? byId.get(entryId) : undefined;
    at;
    at = at.parentId ? byId.get(at.parentId) : undefined
  ) {
    if (at.type === "message") branch.unshift(at.message);
  }
  return branch;
}

describe("served state (R2 provenance)", () => {
  it("locates each prompt in the session file with the prefix it extended", {
    timeout: 60_000,
  }, async () => {
    const provider = await startMockProvider();
    const root = scratchDir("infinitary-served-");
    const home = join(root, "home");
    const sessionsDir = join(root, "sessions");
    mkdirSync(home, { recursive: true });
    mkdirSync(sessionsDir, { recursive: true });
    const store = join(root, "store");
    mkdirSync(store, { recursive: true });
    writeFileSync(join(store, "models.json"), mockModelsJson(provider.port));
    try {
      const runtime = await ModelRuntime.create({
        authPath: join(store, "auth.json"),
        modelsPath: join(store, "models.json"),
      });
      const session = await createPiSessionFactory({ agentDir: join(root, "pi-agent") }).open(
        seatSpec({
          cwd: home,
          sessionsDir,
          binding: { backend: "pi", runtime: runtime },
          model: { provider: "fm-mock", id: "mock-1" },
          tools: [],
        }),
      );
      expect(session.servedState?.()).toBeUndefined();

      const reads: string[] = [];
      const readAt: (string | undefined)[][] = [];
      session.subscribe((event) => {
        if (event.type !== "input_read") return;
        reads.push(event.textSha256);
        readAt.push([event.entry, event.order]);
      });
      await session.prompt("turn one: chart a course", undefined, "order-one");
      const first = session.servedState?.();
      await session.prompt("turn two: report our position", undefined, "order-two");
      const second = session.servedState?.();
      expect(reads).toEqual([
        sha256("turn one: chart a course"),
        sha256("turn two: report our position"),
      ]);
      const file = session.recordPath() as string;
      session.dispose();

      const lines = readFileSync(file, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Entry);
      const sessionId = lines.find((entry) => entry.type === "session")?.id;
      const entries = lines.filter((entry) => entry.type !== "session");
      const byId = new Map(entries.map((entry) => [entry.id, entry]));
      const messageText = (entry: Entry | undefined) => {
        const content = (entry?.message as { content?: unknown } | undefined)?.content;
        return Array.isArray(content)
          ? content.map((part) => (part as { text?: string }).text ?? "").join("")
          : String(content ?? "");
      };

      expect(first?.sessionFile).toBe(file);
      // Pi 0.87 keeps the system prompt as a transcript message, so the first
      // user turn extends that one message rather than an empty prefix.
      const firstBranch = messageBranch(byId, first?.prompt?.parentEntryId ?? null);
      expect(first?.prompt?.prefix?.messageCount).toBe(firstBranch.length);
      expect(firstBranch).toHaveLength(1);
      expect((firstBranch[0] as { role?: string }).role).toBe("system");
      expect(first?.prompt?.prefix?.sha256).toBe(sha256(JSON.stringify(firstBranch)));
      expect(messageText(byId.get(first?.prompt?.entryId ?? ""))).toBe("turn one: chart a course");
      expect(first?.prompt?.textSha256).toBe(sha256("turn one: chart a course"));

      const promptEntry = byId.get(second?.prompt?.entryId ?? "");
      expect(messageText(promptEntry)).toBe("turn two: report our position");
      expect(promptEntry?.parentId).toBe(second?.prompt?.parentEntryId);
      const branch = messageBranch(byId, second?.prompt?.parentEntryId ?? null);
      expect(second?.prompt?.prefix?.messageCount).toBe(branch.length);
      expect(branch.length).toBeGreaterThanOrEqual(2);
      expect(second?.prompt?.prefix?.sha256).toBe(sha256(JSON.stringify(branch)));
      expect(second?.steers).toEqual([]);
      // Each read names the entry its input was saved as, within its session, and the order it
      // was given with, as the Crewmate transcript and the turn's owner find it.
      expect(readAt).toEqual([
        [`id:${sessionId}/${first?.prompt?.entryId}`, "order-one"],
        [`id:${sessionId}/${second?.prompt?.entryId}`, "order-two"],
      ]);
    } finally {
      await provider.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  // INF-10513: a captain's message with a pasted phone screenshot never closed. Pi shrinks a picture
  // past 2000 pixels a side and adds a line saying so after the words it serves; the read still names
  // the words the owner gave, which is how its turn knows the message reached the model.
  it("reads a prompt whose picture Pi shrank under the words it was given", {
    timeout: 60_000,
  }, async () => {
    const provider = await startMockProvider();
    const root = scratchDir("infinitary-served-picture-");
    const home = join(root, "home");
    const sessionsDir = join(root, "sessions");
    mkdirSync(home, { recursive: true });
    mkdirSync(sessionsDir, { recursive: true });
    const store = join(root, "store");
    mkdirSync(store, { recursive: true });
    writeFileSync(join(store, "models.json"), mockModelsJson(provider.port));
    // A real iPhone screenshot, 1320 by 2868 pixels.
    const screenshot = readFileSync(
      join(import.meta.dirname, "../../../packaging/app-store/pictures/iphone-hero.png"),
    ).toString("base64");
    try {
      const runtime = await ModelRuntime.create({
        authPath: join(store, "auth.json"),
        modelsPath: join(store, "models.json"),
      });
      const session = await createPiSessionFactory({ agentDir: join(root, "pi-agent") }).open(
        seatSpec({
          cwd: home,
          sessionsDir,
          binding: { backend: "pi", runtime: runtime },
          model: { provider: "fm-mock", id: "mock-1" },
          tools: [],
        }),
      );
      const reads: [string, string | undefined][] = [];
      session.subscribe((event) => {
        if (event.type === "input_read") reads.push([event.textSha256, event.order]);
      });
      await session.prompt(
        "Read my harbour note",
        [{ mimeType: "image/png", data: screenshot }],
        "order-one",
      );
      const served = session.servedState?.();
      session.dispose();
      expect(provider.requestBodies().at(-1)).toContain(
        "Read my harbour note\\n\\n[Image: original 1320x2868, displayed at 921x2000.",
      );
      expect(reads).toEqual([[sha256("Read my harbour note"), "order-one"]]);
      expect(served?.prompt?.textSha256).toBe(sha256("Read my harbour note"));
    } finally {
      await provider.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  // A prompt Pi could not save never reaches the model, so its session reads no input for it: the
  // owner leaves its line waiting, and the next prompt's read names that prompt's own entry.
  it("reads no input for a prompt whose save failed, and names the next prompt's own entry", {
    timeout: 60_000,
  }, async () => {
    const provider = await startMockProvider();
    const root = scratchDir("infinitary-served-failed-");
    const home = join(root, "home");
    const sessionsDir = join(root, "sessions");
    mkdirSync(home, { recursive: true });
    mkdirSync(sessionsDir, { recursive: true });
    const store = join(root, "store");
    mkdirSync(store, { recursive: true });
    writeFileSync(join(store, "models.json"), mockModelsJson(provider.port));
    try {
      const runtime = await ModelRuntime.create({
        authPath: join(store, "auth.json"),
        modelsPath: join(store, "models.json"),
      });
      const session = await createPiSessionFactory({ agentDir: join(root, "pi-agent") }).open(
        seatSpec({
          cwd: home,
          sessionsDir,
          binding: { backend: "pi", runtime: runtime },
          model: { provider: "fm-mock", id: "mock-1" },
          tools: [],
        }),
      );
      const reads: [string, string | undefined, string | undefined][] = [];
      session.subscribe((event) => {
        if (event.type === "input_read") reads.push([event.textSha256, event.entry, event.order]);
      });
      await session.prompt("turn one: chart a course", undefined, "order-one");
      const asked = provider.requests();
      const failing = vi
        .spyOn(SessionManager.prototype, "appendMessage")
        .mockImplementationOnce(() => {
          throw new Error("The disk is full.");
        });
      const failed: string[] = [];
      session.subscribe((event) => {
        if (event.type === "turn_failed") failed.push(event.error);
      });
      try {
        await session.prompt("turn two: report our position", undefined, "order-two");
        await new Promise((resolve) => setTimeout(resolve, 50));
      } finally {
        failing.mockRestore();
      }
      expect(failed).toEqual(["The disk is full."]);
      expect(provider.requests()).toBe(asked);
      expect(reads.map(([, , order]) => order)).toEqual(["order-one"]);

      await session.prompt("turn two: report our position", undefined, "order-three");
      const served = session.servedState?.();
      session.dispose();
      expect(reads.map(([sha, , order]) => [sha, order])).toEqual([
        [sha256("turn one: chart a course"), "order-one"],
        [sha256("turn two: report our position"), "order-three"],
      ]);
      expect(reads[1]?.[1]).toMatch(new RegExp(`/${served?.prompt?.entryId}$`));
    } finally {
      await provider.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
