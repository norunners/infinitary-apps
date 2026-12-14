import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { QuotaProviderView, QuotaSnapshotView } from "@shared/quota";
import type { PlacedSpec } from "@shared/work";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { conversationImages } from "../helper/besideImages";
import { crewImages } from "../orchestrator/crewImages";
import type { CrewmateSpec } from "../orchestrator/crewSession";
import {
  LOCAL_MACHINE_ID,
  type ModelSession,
  type SessionBinding,
  type SessionFactory,
  type SessionSpec,
} from "../session/session";
import { HomeImages, type HomeImagesOptions } from "./homeImages";
import { PlanRefusals } from "./imageService";

/**
 * INF-11689's approved plan, part 1: `generate_image` and its line are served
 * only while the Image generation switch is on and the crewmate's own
 * computer has a Codex account that is on and not on a Free plan; the
 * Settings row shows while any computer has one; a computer that runs work
 * makes its pictures there and asks the home only the switch, before each
 * call (docs/image-generation.md).
 */

const MINI = "device-mini";
/** The app's tray icon: a real 64 x 64 PNG with transparent pixels. */
const SPRITE = readFileSync(join(__dirname, "../../main/assets/trayIcon.png"));
const CODEX_ACCOUNT = { id: "acct-codex", providerId: "openai-codex", enabled: true };
/** A Grok subscription sign-in, as the vault keeps it. */
const GROK_ACCOUNT = {
  id: "acct-grok",
  providerId: "xai",
  enabled: true,
  kind: "subscription_oauth" as const,
};

/** An allowance reading naming the account's plan, as the quota sensor keeps one. */
function planReading(accountId: string, plan: string): QuotaSnapshotView {
  return {
    providers: [
      {
        provider: "codex",
        label: "Codex",
        accountId,
        plan,
        status: "ok",
        stale: false,
        windows: [{ id: "weekly", label: "weekly", percentRemaining: 60 }],
      } as QuotaProviderView,
    ],
  } as QuotaSnapshotView;
}

type Account = {
  id: string;
  providerId: string;
  enabled: boolean;
  kind?: "subscription_oauth" | "api_key";
};
/** Each computer's accounts and allowance, as the computer port's `signIns` side answers them. */
type Readings = {
  accounts?: () => Account[];
  quota?: () => QuotaSnapshotView | null;
  computers?: () => {
    deviceId: string;
    signIns: { accounts: Account[]; quota: QuotaSnapshotView | null } | null;
  }[];
};

function home(over: Partial<HomeImagesOptions> & Readings = {}): HomeImages {
  const { accounts = () => [], quota = () => null, computers = () => [], ...rest } = over;
  return new HomeImages({
    choice: () => ({}),
    signIns: (machineId) => {
      if (machineId === LOCAL_MACHINE_ID) return { accounts: accounts(), allowance: quota() };
      const there = computers().find((computer) => computer.deviceId === machineId)?.signIns;
      return there ? { accounts: there.accounts, allowance: there.quota } : null;
    },
    workComputers: () => computers().map((computer) => computer.deviceId),
    sessions: {},
    bindAccount: async () => {
      throw new Error("no account is bound here");
    },
    availableModels: () => [],
    catalog: () => [],
    recordUsage: () => {},
    ...rest,
  });
}

describe("where generate_image is served", () => {
  it("is served here while a Codex account here is on, its plan not Free, and the switch on", () => {
    expect(home({ accounts: () => [CODEX_ACCOUNT] }).served(LOCAL_MACHINE_ID)).toBe(true);
    expect(
      home({
        accounts: () => [CODEX_ACCOUNT],
        quota: () => planReading("acct-codex", "plus"),
      }).served(LOCAL_MACHINE_ID),
    ).toBe(true);
    expect(
      home({
        accounts: () => [CODEX_ACCOUNT],
        quota: () => planReading("acct-codex", "free"),
      }).served(LOCAL_MACHINE_ID),
    ).toBe(false);
    expect(
      home({ accounts: () => [{ ...CODEX_ACCOUNT, enabled: false }] }).served(LOCAL_MACHINE_ID),
    ).toBe(false);
    expect(
      home({ accounts: () => [CODEX_ACCOUNT], choice: () => ({ codex: false }) }).served(
        LOCAL_MACHINE_ID,
      ),
    ).toBe(false);
    expect(
      home({ accounts: () => [{ ...CODEX_ACCOUNT, providerId: "xai" }] }).served(LOCAL_MACHINE_ID),
    ).toBe(false);
  });

  it("reads a computer that runs work by its own accounts, never the home's", () => {
    const there = home({
      accounts: () => [],
      computers: () => [
        {
          deviceId: MINI,
          signIns: { accounts: [CODEX_ACCOUNT], quota: planReading("acct-codex", "pro") },
        },
      ],
    });
    expect(there.served(MINI)).toBe(true);
    expect(there.served(LOCAL_MACHINE_ID)).toBe(false);
    const homeOnly = home({
      accounts: () => [CODEX_ACCOUNT],
      computers: () => [{ deviceId: MINI, signIns: null }],
    });
    expect(homeOnly.served(MINI)).toBe(false);
  });

  it("shows the Settings row while any computer has a Codex account that may make pictures, with its switch", () => {
    expect(home().view()).toEqual({ rows: [] });
    expect(home({ accounts: () => [CODEX_ACCOUNT] }).view()).toEqual({
      rows: [{ id: "codex", allowed: true }],
    });
    expect(
      home({
        choice: () => ({ codex: false }),
        computers: () => [{ deviceId: MINI, signIns: { accounts: [CODEX_ACCOUNT], quota: null } }],
      }).view(),
    ).toEqual({ rows: [{ id: "codex", allowed: false }] });
    expect(
      home({
        accounts: () => [CODEX_ACCOUNT],
        quota: () => planReading("acct-codex", "free"),
      }).view(),
    ).toEqual({ rows: [] });
  });
});

describe("where Grok pictures are served", () => {
  it("serves a Grok subscription that is on with its switch on, never a Grok API key", () => {
    expect(home({ accounts: () => [GROK_ACCOUNT] }).served(LOCAL_MACHINE_ID)).toBe(true);
    expect(
      home({ accounts: () => [GROK_ACCOUNT], choice: () => ({ grok: false }) }).served(
        LOCAL_MACHINE_ID,
      ),
    ).toBe(false);
    expect(
      home({ accounts: () => [{ ...GROK_ACCOUNT, enabled: false }] }).served(LOCAL_MACHINE_ID),
    ).toBe(false);
    expect(
      home({ accounts: () => [{ ...GROK_ACCOUNT, kind: "api_key" }] }).served(LOCAL_MACHINE_ID),
    ).toBe(false);
  });

  it("serves a computer only the rows it is asked for", () => {
    const grokOnly = home({ accounts: () => [GROK_ACCOUNT] });
    expect(grokOnly.served(LOCAL_MACHINE_ID, ["codex"])).toBe(false);
    expect(grokOnly.served(LOCAL_MACHINE_ID, ["codex", "grok"])).toBe(true);
  });

  it("shows the Grok row after Codex while a Grok subscription may make pictures", () => {
    expect(home({ accounts: () => [GROK_ACCOUNT] }).view()).toEqual({
      rows: [{ id: "grok", allowed: true }],
    });
    expect(
      home({
        accounts: () => [GROK_ACCOUNT, CODEX_ACCOUNT],
        choice: () => ({ grok: false }),
      }).view(),
    ).toEqual({
      rows: [
        { id: "codex", allowed: true },
        { id: "grok", allowed: false },
      ],
    });
    expect(home({ accounts: () => [{ ...GROK_ACCOUNT, kind: "api_key" }] }).view()).toEqual({
      rows: [],
    });
  });

  it("answers a computer that runs work every row's switch, a row never switched as on", () => {
    expect(home({ choice: () => ({ grok: false }) }).answer()).toEqual({
      choice: { codex: true, grok: false },
    });
  });

  it("serves a computer that runs work Grok pictures only where its contract has the change", () => {
    const binding = {
      backend: "pi",
      accountId: "acct-x",
      runtime: {},
    } as unknown as SessionBinding;
    const there = {
      machineId: MINI,
      cwd: "/work/task-1",
      model: { provider: "anthropic-claude", id: "claude-opus-5-5" },
    } as CrewmateSpec;
    const images = home({
      computers: () => [{ deviceId: MINI, signIns: { accounts: [GROK_ACCOUNT], quota: null } }],
    });
    const lists = (changes: string[]) =>
      ({ listsChange: (_machine: string, change: string) => changes.includes(change) }) as never;
    expect(
      crewImages({ images, machines: lists(["image-generation"]) }, "task-1", there, binding),
    ).toEqual({});
    expect(
      crewImages(
        { images, machines: lists(["image-generation", "grok-pictures"]) },
        "task-1",
        there,
        binding,
      ),
    ).toMatchObject({ images: true });
  });
});

describe("a crewmate session's picture tool", () => {
  const binding = {
    backend: "pi",
    accountId: "acct-codex",
    runtime: {},
  } as unknown as SessionBinding;
  const crewmate = (over: Partial<CrewmateSpec> = {}) =>
    ({
      machineId: LOCAL_MACHINE_ID,
      cwd: "/work/task-1",
      model: { provider: "openai-codex", id: "gpt-6.1-sol" },
      ...over,
    }) as CrewmateSpec;
  const served = home({
    accounts: () => [CODEX_ACCOUNT],
    computers: () => [{ deviceId: MINI, signIns: { accounts: [CODEX_ACCOUNT], quota: null } }],
  });

  it("binds generate_image here only while served", () => {
    expect(crewImages({ images: served }, "task-1", crewmate(), binding)).toMatchObject({
      images: true,
      onGenerateImage: expect.any(Function),
    });
    expect(crewImages({ images: home() }, "task-1", crewmate(), binding)).toEqual({});
    expect(crewImages({}, "task-1", crewmate(), binding)).toEqual({});
  });

  it("gives an unsafe data reader no picture tool", () => {
    expect(crewImages({ images: served }, "task-1", crewmate({ fenced: true }), binding)).toEqual(
      {},
    );
  });

  it("serves a computer that runs work only where its contract has the change", () => {
    const there = crewmate({ machineId: MINI });
    const machines = (lists: boolean) => ({ listsChange: () => lists }) as never;
    expect(
      crewImages({ images: served, machines: machines(false) }, "task-1", there, binding),
    ).toEqual({});
    expect(
      crewImages({ images: served, machines: machines(true) }, "task-1", there, binding),
    ).toMatchObject({
      images: true,
      imageChoice: expect.any(Function),
      onImageUsage: expect.any(Function),
    });
  });
});

describe("a picture on a computer that runs work", () => {
  const plusHere = {
    accounts: async () => [CODEX_ACCOUNT],
    allowance: async () => planReading("acct-codex", "plus"),
    refusals: new PlanRefusals(),
  };
  const spec = (tools: string[]) =>
    ({
      tools,
      model: { provider: "openai-codex", id: "gpt-6.1-sol" },
      binding: {},
    }) as unknown as Pick<PlacedSpec, "tools" | "model"> & {
      binding: Pick<PlacedSpec["binding"], "project">;
    };

  /** That computer's session host, with a home answering the switch as given. */
  function there(
    answer: { choice: { codex?: boolean }; model?: { provider: string; id: string } } | Error,
  ) {
    const asked: string[] = [];
    const bound: string[] = [];
    const host = {
      images: plusHere,
      factories: {
        pi: {
          open: async () => {
            throw new Error("the stand-in run opens no session");
          },
        } as never,
      },
      bind: async (asking: PlacedSpec["binding"]) => {
        bound.push(String((asking as { accountId?: string }).accountId));
        return { backend: "pi", accountId: "acct-codex", runtime: {} } as unknown as SessionBinding;
      },
    };
    const input = {
      ask: async (channel: string, args: Record<string, unknown>) => {
        asked.push(
          channel === "inf:work:image-usage" ? `${channel} ${String(args.accountId)}` : channel,
        );
        if (channel === "inf:work:image-choice") {
          if (answer instanceof Error) throw answer;
          return answer;
        }
        return { ok: true };
      },
      log: () => {},
      taskId: "task-1",
      binding: { backend: "pi", accountId: "acct-codex", runtime: {} } as unknown as SessionBinding,
      cwd: "/nowhere/work",
      taskFolder: "/nowhere",
    };
    return { host, input, asked, bound };
  }

  it("is bound only when the home named the tool", () => {
    const { host, input } = there({ choice: {} });
    expect(conversationImages(host, spec(["bash"]), input)).toBeUndefined();
    expect(conversationImages(host, spec(["bash", "generate_image"]), input)).toEqual(
      expect.any(Function),
    );
    expect(
      conversationImages({ ...host, images: undefined }, spec(["generate_image"]), input),
    ).toBeUndefined();
  });

  it("sends nothing when the home says the switch is off or cannot be asked", async () => {
    for (const [answer, words] of [
      [{ choice: { codex: false } }, "Image generation is off in Settings > Intelligence"],
      [
        new Error("the home is out of reach"),
        "the computer that holds the Image generation switches could not be asked, so nothing was sent",
      ],
    ] as const) {
      const { host, input, asked, bound } = there(answer);
      const generate = conversationImages(host, spec(["generate_image"]), input);
      const made = await generate?.({ prompt: "A fox", path: "fox.png" });
      expect(bound).toEqual([]);
      expect(asked[0]).toBe("inf:work:image-choice");
      expect(made).toMatchObject({ isError: true });
      expect(made?.text).toContain(words);
    }
  });

  it("reads a Grok switch an older home leaves out as off", async () => {
    const { host, input, bound } = there({ choice: { codex: true } });
    const grokHere = {
      ...host,
      images: {
        accounts: async () => [GROK_ACCOUNT],
        // The Grok meter with shared credits left.
        allowance: async () =>
          ({
            providers: [
              {
                provider: "grok",
                label: "Grok",
                accountId: "acct-grok",
                status: "ok",
                stale: false,
                windows: [{ id: "credits", label: "credits", percentRemaining: 80 }],
              },
            ],
          }) as unknown as QuotaSnapshotView,
        refusals: new PlanRefusals(),
      },
    };
    const generate = conversationImages(grokHere, spec(["generate_image"]), input);
    const made = await generate?.({ prompt: "A fox", path: "fox.jpg" });
    expect(bound).toEqual([]);
    expect(made?.text).toBe(
      "generate_image made nothing: Grok is off under Image generation in Settings > Intelligence.",
    );
  });

  it("makes the picture there, asks the home first, and books what it spent at the home", async () => {
    // The home answers the switch and the cheapest Codex model work may use.
    const cheapest = { provider: "openai-codex", id: "gpt-6.1-mini" };
    const { host, input, asked, bound } = there({ choice: {}, model: cheapest });
    const cwd = join(scratchDir("beside-images-"), "work");
    mkdirSync(cwd, { recursive: true });
    // The Codex backend's one picture reply, as the picture session's runtime streams it.
    const runtime = {
      streamSimple: (_model: unknown, _context: unknown, options?: Record<string, unknown>) => {
        const onEvent = options?.onProviderStreamEvent as
          | ((data: unknown) => Promise<void>)
          | undefined;
        const sent = (async () => {
          await onEvent?.({
            type: "response.output_item.done",
            item: {
              type: "image_generation_call",
              status: "completed",
              result: SPRITE.toString("base64"),
            },
          });
          return {
            usage: { input: 900, output: 60, cacheRead: 0, cacheWrite: 0, totalTokens: 960 },
          };
        })();
        return { result: () => sent };
      },
    };
    const opened: SessionSpec[] = [];
    const picturing = {
      ...host,
      factories: {
        pi: {
          open: async (spec: SessionSpec) => {
            opened.push(spec);
            const streamed = (spec.binding as { runtime: typeof runtime }).runtime;
            return {
              subscribe: () => () => {},
              prompt: async () => {
                await streamed.streamSimple(spec.model, {}, {}).result();
              },
              abort: async () => {},
              dispose: () => {},
            } as unknown as ModelSession;
          },
        } as unknown as SessionFactory,
      },
      bind: async (asking: PlacedSpec["binding"]) => {
        bound.push(String((asking as { accountId?: string }).accountId));
        return { backend: "pi", accountId: "acct-codex", runtime } as unknown as SessionBinding;
      },
    };
    const generate = conversationImages(picturing, spec(["generate_image"]), {
      ...input,
      cwd,
      taskFolder: cwd,
    });
    const made = await generate?.({ prompt: "A fox", path: "fox.png" });

    expect(made?.text).toContain(
      'generate_image made "fox.png" with Codex: 64 x 64 PNG, with transparent pixels.',
    );
    expect(readFileSync(join(cwd, "fox.png")).equals(SPRITE)).toBe(true);
    expect(bound).toEqual(["acct-codex"]);
    expect(opened.map((each) => each.model)).toEqual([cheapest]);
    // One ask before the one account's request, and the usage booked at the home.
    expect(asked).toEqual(["inf:work:image-choice", "inf:work:image-usage acct-codex"]);
  });
});
