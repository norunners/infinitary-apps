import type { HostBrowserInput, HostPageEvents } from "@core/host";
import { describe, expect, it, vi } from "vitest";
import {
  AskGrants,
  type PageClipboard,
  type ProtocolPage,
  protocolCommands,
  protocolMessage,
  protocolState,
} from "./pageProtocol";

/**
 * The captain's copy from a held task browser through the page protocol
 * (docs/task-browser.md, "Copy"). The captain's words: "currently i can't
 * copy some text from within a task browser to my desktop". The review of
 * that fix found a release overtaking the press that waits for its site's
 * grant, inputs waiting on each other's answers, a copy key for a window on
 * another computer losing what the page's computer held or reading another
 * copy key's put-back, and a refused write or a copy of nothing bringing the
 * old words back as a copy while a write of the same words brought nothing,
 * even after a later click. A press reaches the page before anything reads
 * the clipboard, since on Linux that read holds the page's computer until
 * something else wakes it, and a copy comes back when the page's guard says
 * it put words. The engine
 * is a stand-in that answers the protocol as the browser does and tells what
 * the page's guard tells; both real engines are driven by the task's live
 * proof, and the guard itself by `tests/browser/page-guard-copy.test.ts`.
 */

const SITE = "https://docs.example";

/** The forms the clipboard holds, by name, as the computer's clipboard keeps them. */
class Clipboard implements PageClipboard {
  forms = new Map<string, string>();
  emptied = 0;
  reads = 0;
  /** The forms `systemClipboard` writes back whole. */
  private static readonly KEPT = new Set(["text/plain", "text/html", "text/rtf", "image/png"]);

  readText = (): string => {
    this.reads += 1;
    return this.forms.get("text/plain") ?? "";
  };
  keep = (): (() => void) | undefined => {
    if (![...this.forms.keys()].every((form) => Clipboard.KEPT.has(form))) return undefined;
    const held = new Map(this.forms);
    return () => {
      this.forms = new Map(held);
    };
  };
  clear = (): void => {
    this.emptied += 1;
    this.forms.clear();
  };
  empty = (): boolean => this.forms.size === 0;
}

/**
 * A page whose input commands go to `onInput`, as the engine runs them,
 * whose site's write grant takes as long as `holdGrant` says, and whose
 * engine answers each input once `holdAnswers` lets it.
 */
function page(onInput: (method: string, params: Record<string, unknown>) => void = () => {}) {
  const clipboard = new Clipboard();
  const dispatched: string[] = [];
  let granting: Promise<void> = Promise.resolve();
  let answering: Promise<void> = Promise.resolve();
  const grants = new AskGrants(() => granting);
  const events = new Proxy({} as HostPageEvents, { get: () => () => undefined });
  const shared: ProtocolPage = {
    sendTo: async <T>(method: string, params: Record<string, unknown> = {}) => {
      if (method === "Input.dispatchMouseEvent" || method === "Input.dispatchKeyEvent") {
        dispatched.push(String(params.type));
        onInput(method, params);
        await answering;
      }
      return {} as T;
    },
    events,
    onRefused: () => undefined,
    allow: () => false,
    grants,
    alive: () => true,
    url: () => `${SITE}/notes`,
    clipboard,
  };
  const state = protocolState(shared, { width: 800, height: 600 });
  grants.holdWrites();
  return {
    clipboard,
    dispatched,
    commands: protocolCommands(shared, state),
    holdGrant: (until: Promise<void>) => {
      granting = until;
    },
    holdAnswers: (until: Promise<void>) => {
      answering = until;
    },
    /** What the page's guard tells the host. */
    guard: (payload: string) =>
      protocolMessage(shared, state, "Runtime.bindingCalled", {
        name: state.pickerBinding,
        payload,
      }),
  };
}

const click = (type: "down" | "up"): HostBrowserInput => ({
  kind: "pointer",
  type,
  x: 40,
  y: 60,
  button: "left",
  clickCount: 1,
  modifiers: 0,
});

const COPY_KEY: HostBrowserInput = {
  kind: "key",
  type: "down",
  key: "c",
  code: "KeyC",
  keyCode: 67,
  modifiers: 4,
  command: "copy",
};

describe("the captain's inputs reach the page in the order they came", () => {
  it("sends a release after its press while the press waits for its site's grant", async () => {
    const { commands, dispatched, holdGrant } = page();
    let grant = () => {};
    holdGrant(new Promise<void>((resolve) => (grant = resolve)));
    const press = commands.input(click("down"));
    const release = commands.input(click("up"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    grant();
    await Promise.all([press, release]);
    expect(dispatched).toEqual(["mousePressed", "mouseReleased"]);
  });

  it("sends a drag's moves as they come, without waiting for the page to run each", async () => {
    const { commands, dispatched, holdAnswers } = page();
    let answer = () => {};
    holdAnswers(new Promise<void>((resolve) => (answer = resolve)));
    const move = (x: number): HostBrowserInput => ({
      kind: "pointer",
      type: "move",
      x,
      y: 60,
      button: "left",
      clickCount: 0,
      modifiers: 0,
    });
    const moves = [commands.input(move(50)), commands.input(move(60)), commands.input(move(70))];
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(dispatched).toEqual(["mouseMoved", "mouseMoved", "mouseMoved"]);
    answer();
    await Promise.all(moves);
  });
});

describe("a copy key for a window on another computer", () => {
  it("brings back the words the page copied", async () => {
    let copy: () => void = () => {};
    const { commands, clipboard, guard } = page((_, params) => {
      if (params.commands) copy();
    });
    clipboard.forms.set("text/plain", "words held before");
    copy = () => {
      guard("copy");
      clipboard.forms.set("text/plain", "words held before");
      guard("copied");
    };
    expect(await commands.input(COPY_KEY, { carry: true })).toEqual({
      copied: "words held before",
    });
  });

  it("puts back every form the clipboard held when the page copied nothing", async () => {
    const { commands, clipboard } = page();
    clipboard.forms.set("text/plain", "words held before");
    clipboard.forms.set("text/html", "<b>words held before</b>");
    clipboard.forms.set("text/rtf", "{\\rtf1 words held before}");
    expect(await commands.input(COPY_KEY, { carry: true })).toEqual({});
    expect(Object.fromEntries(clipboard.forms)).toEqual({
      "text/plain": "words held before",
      "text/html": "<b>words held before</b>",
      "text/rtf": "{\\rtf1 words held before}",
    });
  });

  it("never empties a clipboard holding a form it cannot put back", async () => {
    const { commands, clipboard } = page();
    clipboard.forms.set("text/uri-list", "file:///Users/someone/report.pdf");
    expect(await commands.input(COPY_KEY, { carry: true })).toEqual({});
    expect(clipboard.emptied).toBe(0);
    expect(Object.fromEntries(clipboard.forms)).toEqual({
      "text/uri-list": "file:///Users/someone/report.pdf",
    });
  });

  it("keeps a picture the page copied alone instead of putting the old words back", async () => {
    let copy: () => void = () => {};
    const { commands, clipboard } = page((_, params) => {
      if (params.commands) copy();
    });
    clipboard.forms.set("text/plain", "words held before");
    copy = () => clipboard.forms.set("image/png", "a chart's picture");
    expect(await commands.input(COPY_KEY, { carry: true })).toEqual({});
    expect(Object.fromEntries(clipboard.forms)).toEqual({ "image/png": "a chart's picture" });
  });

  it("brings back nothing from two quick copy keys with nothing selected, and puts the words back", async () => {
    const { commands, clipboard } = page();
    clipboard.forms.set("text/plain", "words held before");
    const first = commands.input(COPY_KEY, { carry: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const second = commands.input(COPY_KEY, { carry: true });
    expect(await Promise.all([first, second])).toEqual([{}, {}]);
    expect(Object.fromEntries(clipboard.forms)).toEqual({ "text/plain": "words held before" });
  });
});

describe("a site's copy button for a window on another computer", () => {
  /** A click on the button, whose release runs `onRelease` as the page's handler. */
  async function pressButton(onRelease: (p: ReturnType<typeof page>) => void) {
    let p: ReturnType<typeof page> | undefined;
    p = page((_, params) => {
      if (params.type === "mouseReleased" && p) onRelease(p);
    });
    p.clipboard.forms.set("text/plain", "words held before");
    await p.commands.input(click("down"), { carry: true });
    return p.commands.input(click("up"), { carry: true });
  }

  it("brings back the words its write put there", async () => {
    const answer = await pressButton(({ guard, clipboard }) => {
      guard("write");
      clipboard.forms.set("text/plain", "the link it copied");
      guard("written");
    });
    expect(answer).toEqual({ copied: "the link it copied" });
  });

  it("brings back the words its write put there again", async () => {
    const answer = await pressButton(({ guard, clipboard }) => {
      guard("write");
      clipboard.forms.set("text/plain", "words held before");
      guard("written");
    });
    expect(answer).toEqual({ copied: "words held before" });
  });

  it("brings back its words when another click comes while it waits", async () => {
    let p: ReturnType<typeof page> | undefined;
    let releases = 0;
    p = page((_, params) => {
      if (params.type !== "mouseReleased" || !p) return;
      releases += 1;
      if (releases > 1) return;
      p.guard("write");
      p.clipboard.forms.set("text/plain", "words held before");
      p.guard("written");
    });
    p.clipboard.forms.set("text/plain", "words held before");
    await p.commands.input(click("down"), { carry: true });
    const button = p.commands.input(click("up"), { carry: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const elsewhere = [
      p.commands.input(click("down"), { carry: true }),
      p.commands.input(click("up"), { carry: true }),
    ];
    expect(await button).toEqual({ copied: "words held before" });
    await Promise.all(elsewhere);
  });

  it("brings back nothing when its write was refused", async () => {
    const answer = await pressButton(({ guard }) => {
      guard("write");
      guard("refused");
    });
    expect(answer).toEqual({});
  });

  // On Linux the clipboard read at a write's start runs other work while it
  // waits, which may bring that write's end before the read returns.
  it("ends a write whose end came during the read at its start, so a later click waits on no write", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      // An input's answer, and how long the page's computer took to give it on the faked clock.
      const answered = async (p: ReturnType<typeof page>, input: HostBrowserInput) => {
        const start = Date.now();
        let done = false;
        const asked = p.commands.input(input, { carry: true }).finally(() => {
          done = true;
        });
        while (!done) await vi.advanceTimersByTimeAsync(10);
        return { answer: await asked, took: Date.now() - start };
      };
      let written: ReturnType<typeof page> | undefined;
      let releases = 0;
      written = page((_, params) => {
        if (params.type !== "mouseReleased" || !written) return;
        releases += 1;
        if (releases > 1) return;
        const { guard, clipboard } = written;
        const read = clipboard.readText;
        clipboard.readText = () => {
          clipboard.readText = read;
          guard("written");
          return read();
        };
        guard("write");
        clipboard.forms.set("text/plain", "the link it copied");
      });
      written.clipboard.forms.set("text/plain", "words held before");
      await answered(written, click("down"));
      expect((await answered(written, click("up"))).answer).toEqual({
        copied: "the link it copied",
      });
      const quiet = page();
      expect((await answered(written, click("up"))).took).toBe(
        (await answered(quiet, click("up"))).took,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("brings back the words its copy command put there", async () => {
    const answer = await pressButton(({ guard, clipboard }) => {
      guard("copy");
      clipboard.forms.set("text/plain", "the link it copied");
      guard("copied");
    });
    expect(answer).toEqual({ copied: "the link it copied" });
  });

  // The captain's own clipboard may not hold the words the page's computer already held.
  it("brings back the words its copy command put there again", async () => {
    const answer = await pressButton(({ guard, clipboard }) => {
      guard("copy");
      clipboard.forms.set("text/plain", "words held before");
      guard("copied");
    });
    expect(answer).toEqual({ copied: "words held before" });
  });

  it("brings back nothing, and never reads the clipboard, when its copy command copied nothing", async () => {
    let board: Clipboard | undefined;
    const answer = await pressButton(({ guard, clipboard }) => {
      board = clipboard;
      guard("copy");
      guard("copied nothing");
    });
    expect(answer).toEqual({});
    expect(board?.reads).toBe(0);
  });
});

// The rule, checked for every input the view sends: every input to a page on
// another computer reaches the page before that computer reads its
// clipboard, since on Linux that read holds the page's computer until
// something else wakes it, and when the page neither copies nor writes it
// reads it never; the copy and cut keys, which empty it first, and a paste
// key bringing words, which compares them with it, read it by design.
describe("an input for a window on another computer", () => {
  const point = { x: 40, y: 60, modifiers: 0 };
  function everyInput(): HostBrowserInput[] {
    const inputs: HostBrowserInput[] = [{ kind: "wheel", ...point, deltaX: 0, deltaY: 120 }];
    for (const type of ["move", "down", "up"] as const)
      for (const button of ["none", "left", "middle", "right"] as const)
        inputs.push({
          kind: "pointer",
          type,
          button,
          clickCount: type === "move" ? 0 : 1,
          ...point,
        });
    for (const type of ["down", "up"] as const)
      for (const command of [
        undefined,
        "selectAll",
        "undo",
        "redo",
        "cut",
        "copy",
        "paste",
      ] as const)
        for (const clipboard of [undefined, "words on the captain's clipboard"]) {
          if (type === "down" && (command === "copy" || command === "cut")) continue;
          if (type === "down" && command === "paste" && clipboard) continue;
          inputs.push({
            kind: "key",
            type,
            key: "a",
            code: "KeyA",
            keyCode: 65,
            modifiers: command ? 4 : 0,
            ...(command ? { command } : {}),
            ...(clipboard ? { clipboard } : {}),
          });
        }
    return inputs;
  }

  it("reaches the page before its computer reads the clipboard, and one the page copies nothing for reads it never", async () => {
    const inputs = everyInput();
    const readings = await Promise.all(
      inputs.map(async (input) => {
        let p: ReturnType<typeof page> | undefined;
        let readsAtPage = -1;
        p = page(() => {
          if (p && readsAtPage < 0) readsAtPage = p.clipboard.reads;
        });
        p.clipboard.forms.set("text/plain", "words held before");
        await p.commands.input(input, { carry: true });
        return { input, readsAtPage, reads: p.clipboard.reads };
      }),
    );
    expect(readings.filter((reading) => reading.readsAtPage !== 0 || reading.reads !== 0)).toEqual(
      [],
    );
    expect(readings).toHaveLength(36);
  });
});
