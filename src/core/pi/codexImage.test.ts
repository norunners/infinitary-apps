import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  type CodexReply,
  type CodexRequest,
  codexImageBackend,
} from "../../../tests/helpers/codexImageBackend";
import { crewmateToolDelegate } from "../../../tests/helpers/crewmateToolDelegate";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { generateImage } from "../image/imageService";
import { crewmateSessionSpec } from "../orchestrator/crewSession";
import { appPathsFor, crewmateEvidenceDir } from "../paths";
import { LOCAL_MACHINE_ID, type SessionEvent } from "../session/session";
import { IMAGE_INSTRUCTION, imagePayload, runCodexImage } from "./codexImage";
import { catalogRefreshesSettled } from "./modelRuntime";
import { createPiSessionFactory } from "./session";
import type { ModelRuntime } from "./types";

/**
 * INF-11689's approved plan, part 1: a crewmate's `generate_image` makes one
 * picture in a short Pi session of its own on a Codex account, whose request
 * carries the Codex backend's hosted image tool, and writes it as a new PNG.
 * Each test talks to a local stand-in for the Codex backend's Responses
 * socket (`tests/helpers/codexImageBackend.ts`). The pictures are real PNGs
 * from this repository.
 */

type Request = CodexRequest;

const closers: (() => Promise<void>)[] = [];

const codexBackend = (reply: (request: Request, index: number) => CodexReply) =>
  codexImageBackend(reply, (close) => closers.push(close));

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  await catalogRefreshesSettled();
});

/** The app's tray icon: 64 x 64, with transparent pixels around its mark. */
const SPRITE = readFileSync(join(__dirname, "../../main/assets/trayIcon.png"));
/** A before-and-after fixture picture: 480 x 270, RGB with no alpha. */
const SCENE = readFileSync(
  join(__dirname, "../../../tests/fixtures/before-after-pictures/d376baa0bcd6124d.png"),
);

function isPicture(request: Request): boolean {
  return (request.tools as { type?: string }[] | undefined)?.[0]?.type === "image_generation";
}

function textOf(input: unknown): string {
  return JSON.stringify(input);
}

const CODEX = { provider: "openai-codex", id: "gpt-6.1-sol" };

type Booked = { taskId: string; accountId: string; usage: unknown };

/**
 * A crewmate's real Pi session with `generate_image` bound as the crew binds
 * it here: every call makes its picture on the given accounts, the first
 * the crewmate's own.
 */
async function crewmate(runtime: ModelRuntime, accounts = ["acct-codex"]) {
  const root = scratchDir("codex-image-crewmate-");
  const paths = appPathsFor(root);
  const cwd = join(root, "worktrees", "task-1");
  mkdirSync(cwd, { recursive: true });
  const factory = createPiSessionFactory({ agentDir: join(root, "pi") });
  const booked: Booked[] = [];
  const bound: string[] = [];
  const evidenceDir = crewmateEvidenceDir(paths, "task-1");
  const spec = crewmateSessionSpec(
    paths,
    {
      ...crewmateToolDelegate(),
      machineId: LOCAL_MACHINE_ID,
      taskId: "task-1",
      cwd,
      evidenceDir,
      model: CODEX,
      images: true,
      onGenerateImage: (input, signal) =>
        generateImage(
          {
            choice: () => ({}),
            accounts: () =>
              accounts.map((id) => ({
                id,
                row: "codex" as const,
                enabled: true,
                plan: "plus",
                spent: false,
                onCredits: false,
              })),
            bind: async (account) => {
              bound.push(account.id);
              return { backend: "pi", accountId: account.id, runtime };
            },
            open: factory.open,
            model: () => CODEX,
            recordUsage: ({ taskId, accountId, usage }) =>
              booked.push({ taskId, accountId, usage }),
          },
          {
            taskId: "task-1",
            cwd,
            roots: [cwd, join(evidenceDir, "..")],
            own: accounts[0],
          },
          input,
          signal,
        ),
    },
    { backend: "pi", accountId: accounts[0], runtime },
  );
  const session = await factory.open(spec);
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  closers.push(async () => {
    session.dispose();
    await session.closed();
  });
  return { spec, session, events, cwd, booked, bound };
}

/** What the crewmate's request after the call read back, as text and pictures. */
function answerOf(requests: Request[]) {
  const last = requests.at(-1) as Request;
  const output = (last.input as { type: string; output?: unknown }[]).find(
    (item) => item.type === "function_call_output",
  );
  return { text: textOf(output?.output), images: textOf(last.input) };
}

describe("a crewmate's generate_image on a Codex plan", () => {
  // INF-12002's approved plan: the tool asks each service for the path's
  // format, so a .jpg path asks OpenAI's image tool for "jpeg".
  it("asks the image tool for a JPEG on a .jpg path and a PNG on a .png path", () => {
    const asked = (format: "png" | "jpg") =>
      (
        imagePayload({ model: "gpt-6.1-sol" }, { size: "auto", background: "opaque", format }) as {
          tools: { output_format: string }[];
        }
      ).tools[0]?.output_format;
    expect(asked("jpg")).toBe("jpeg");
    expect(asked("png")).toBe("png");
  });

  it("makes the picture in a session of its own and writes it as a new PNG", async () => {
    const args = {
      prompt: "A small fox sprite, flat colors, on a transparent background",
      path: "art/fox.png",
      size: "1024x1024",
      background: "transparent",
    } as const;
    const { requests, runtime } = await codexBackend((request, n) =>
      isPicture(request)
        ? { kind: "picture", png: SPRITE }
        : n === 1
          ? { kind: "call", args }
          : { kind: "done" },
    );
    const { spec, session, events, cwd, booked } = await crewmate(runtime);
    expect(spec.instructions.base).toContain(
      "You can make pictures with your `generate_image` tool",
    );

    await session.prompt("Draw the fox sprite for the game.");

    expect(requests.map(isPicture)).toEqual([false, true, false]);
    const picture = requests[1] as Request;
    // The hosted tool, required, a PNG at the asked size and background, nothing stored.
    expect(picture.tools).toEqual([
      {
        type: "image_generation",
        model: "gpt-image-2",
        output_format: "png",
        background: "transparent",
        size: "1024x1024",
      },
    ]);
    expect(picture.tool_choice).toBe("required");
    expect(picture.store).toBe(false);
    expect(picture.previous_response_id).toBeUndefined();
    // Only the instruction and the prompt go: no working copy, no conversation.
    const input = picture.input as { role: string; content: unknown }[];
    expect(input.map((item) => item.role)).toEqual(["developer", "user"]);
    expect(textOf(input[0]?.content)).toContain(IMAGE_INSTRUCTION);
    expect(input[1]?.content).toEqual([{ type: "input_text", text: args.prompt }]);
    expect(textOf(picture)).not.toContain(cwd);
    expect(textOf(picture)).not.toContain("Draw the fox sprite for the game");

    // The file is the picture, byte for byte, and the crewmate reads its facts and sees it.
    expect(readFileSync(join(cwd, "art/fox.png")).equals(SPRITE)).toBe(true);
    const answered = answerOf(requests);
    expect(answered.text).toContain(
      'generate_image made \\"art/fox.png\\" with Codex: 64 x 64 PNG, with transparent pixels.',
    );
    expect(answered.images).toContain(SPRITE.toString("base64"));
    expect(
      events.find((event) => event.type === "tool_end" && event.toolName === "generate_image"),
    ).toMatchObject({ isError: false });
    // What the picture's request spent, the turn's 900 in and 60 out and the
    // image tool's own 70 in and 1,400 out, is booked on its account, under the task.
    expect(booked).toEqual([
      {
        taskId: "task-1",
        accountId: "acct-codex",
        usage: expect.objectContaining({ input: 970, output: 1460 }),
      },
    ]);
  });

  it("sends the reference pictures it names, and says an opaque picture is opaque", async () => {
    const args = { prompt: "The same scene at night", path: "night.png", references: ["day.png"] };
    const { requests, runtime } = await codexBackend((request, n) =>
      isPicture(request)
        ? { kind: "picture", png: SCENE }
        : n === 1
          ? { kind: "call", args }
          : { kind: "done" },
    );
    const { session, cwd } = await crewmate(runtime);
    writeFileSync(join(cwd, "day.png"), SCENE);

    await session.prompt("Make the night version of the scene.");

    const sent = textOf(requests[1]);
    expect(sent).toContain(`data:image/png;base64,${SCENE.toString("base64")}`);
    expect(answerOf(requests).text).toContain(
      'generate_image made \\"night.png\\" with Codex: 480 x 270 PNG, fully opaque.',
    );
  });

  it("never replaces a file, and sends nothing when the path is taken", async () => {
    const { requests, runtime } = await codexBackend((_request, n) =>
      n === 1 ? { kind: "call", args: { prompt: "A fox", path: "fox.png" } } : { kind: "done" },
    );
    const { session, cwd, bound } = await crewmate(runtime);
    writeFileSync(join(cwd, "fox.png"), "kept");

    await session.prompt("Draw a fox.");

    expect(requests.map(isPicture)).toEqual([false, false]);
    expect(bound).toEqual([]);
    expect(readFileSync(join(cwd, "fox.png"), "utf8")).toBe("kept");
    expect(answerOf(requests).text).toContain(
      'generate_image made nothing: \\"fox.png\\" already exists; name a new file.',
    );
  });

  it("writes nothing outside the working copy and task folder", async () => {
    const outside = join(scratchDir("codex-image-outside-"), "fox.png");
    const { requests, runtime } = await codexBackend((_request, n) =>
      n === 1 ? { kind: "call", args: { prompt: "A fox", path: outside } } : { kind: "done" },
    );
    const { session } = await crewmate(runtime);

    await session.prompt("Draw a fox.");

    expect(requests.map(isPicture)).toEqual([false, false]);
    expect(existsSync(outside)).toBe(false);
    expect(answerOf(requests).text).toContain("is outside your working copy and task folder");
  });

  it("answers a declined prompt in fixed words, and tries no other account", async () => {
    const { requests, runtime } = await codexBackend((request, n) =>
      isPicture(request)
        ? { kind: "fail", code: "moderation_blocked" }
        : n === 1
          ? { kind: "call", args: { prompt: "A fox", path: "fox.png" } }
          : { kind: "done" },
    );
    const { session, cwd, bound } = await crewmate(runtime, ["acct-a", "acct-b"]);

    await session.prompt("Draw a fox.");

    expect(bound).toEqual(["acct-a"]);
    expect(existsSync(join(cwd, "fox.png"))).toBe(false);
    const { text } = answerOf(requests);
    expect(text).toContain(
      "generate_image made nothing: OpenAI declined this prompt or its reference pictures; change them and try again.",
    );
    expect(text).not.toContain("The request was not completed");
  });

  it("passes a limited account's call to the next account", async () => {
    let pictures = 0;
    const { requests, runtime } = await codexBackend((request, n) => {
      if (isPicture(request)) {
        pictures += 1;
        return pictures === 1
          ? { kind: "fail", code: "usage_limit_reached" }
          : { kind: "picture", png: SPRITE };
      }
      return n === 1
        ? { kind: "call", args: { prompt: "A fox", path: "fox.png" } }
        : { kind: "done" };
    });
    const { session, cwd, bound } = await crewmate(runtime, ["acct-a", "acct-b"]);

    await session.prompt("Draw a fox.");

    expect(bound).toEqual(["acct-a", "acct-b"]);
    expect(readFileSync(join(cwd, "fox.png")).equals(SPRITE)).toBe(true);
    expect(requests.filter(isPicture)).toHaveLength(2);
  });
});

describe("what a picture is booked as costing", () => {
  // The captain's answer on this change's review: a picture's tokens are
  // priced at the picture model's listed rates, so the Usage tab and a task's
  // cost limit see what it cost.
  it("prices the image tool's tokens at gpt-image-2's listed rates, and at nothing when no listing is found", async () => {
    const { runtime } = await codexBackend(() => ({ kind: "picture", png: SPRITE }));
    const factory = createPiSessionFactory({
      agentDir: join(scratchDir("codex-image-cost-"), "pi"),
    });
    const picture = (session: ModelRuntime) =>
      runCodexImage(
        {
          open: factory.open,
          runtime: session,
          accountId: "acct-codex",
          machine: LOCAL_MACHINE_ID,
          owner: "task-1",
          model: CODEX,
          cwd: scratchDir("codex-image-cost-cwd-"),
        },
        {
          prompt: "A small fox sprite",
          references: [],
          size: "auto",
          background: "transparent",
          format: "png",
        },
      );
    const unlisted = new Proxy(runtime, {
      get(target, property) {
        if (property === "getModelOfType") return () => undefined;
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const listed = await picture(runtime);
    const before = await picture(unlisted);
    expect(listed.picture).toBeDefined();
    // The stand-in's image tool spends 70 in, and 100 text and 1,300 picture
    // tokens out: at $8 per million for text and $30 for pictures,
    // $0.00056 + $0.0008 + $0.039.
    expect((listed.usage?.cost.total ?? 0) - (before.usage?.cost.total ?? 0)).toBeCloseTo(
      0.04036,
      8,
    );
    expect(listed.usage?.input).toBe(before.usage?.input);
  });
});
